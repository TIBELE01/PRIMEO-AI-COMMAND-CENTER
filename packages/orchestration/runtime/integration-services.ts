import type { ToolServices } from "@primeo/agent-system";
import {
  createN8nClient,
  N8nError,
  type N8nClient,
  type N8nConfig,
} from "@primeo/integrations/n8n";
import {
  createZohoClient,
  ZohoError,
  type ZohoClient,
  type ZohoConfig,
} from "@primeo/integrations/zoho";
import { McpError, openMcpSession } from "@primeo/integrations/mcp";
import type { ConnectorJobStore } from "@primeo/integrations/supabase";
import { OrchestrationError } from "../engine/orchestrator";
import type { TraceSink } from "../engine/types";

/** Configuration des connecteurs externes, fournie par l'environnement de l'API (jamais écrite en base). */
export interface IntegrationConfig {
  n8n?: (N8nConfig & { apiPublicUrl?: string | undefined }) | undefined;
  zoho?: ZohoConfig | undefined;
  /** Lit un secret du coffre (intégration « mcp ») ; `null` s'il est absent ou si le coffre est désactivé. */
  readVaultSecret?: ((integration: string, name: string) => Promise<string | null>) | undefined;
  /** Remplaçables pour les tests. */
  mcpOptions?: { allowPrivateNetwork?: boolean; fetchImpl?: typeof fetch } | undefined;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "Erreur inconnue.";

/** Services d'outils des agents pour n8n, Zoho et MCP (listes blanches appliquées ici). */
export function createIntegrationToolServices(deps: {
  store: ConnectorJobStore;
  config: IntegrationConfig;
}): Pick<
  ToolServices,
  | "listWorkflows"
  | "startWorkflow"
  | "getWorkflowRun"
  | "zohoSearch"
  | "zohoInvoices"
  | "zohoCreate"
  | "mcpListTools"
  | "mcpCall"
> {
  const { store, config } = deps;
  let zoho: ZohoClient | null = null;
  const zohoClient = (): ZohoClient => {
    if (!config.zoho) throw new Error("Zoho n'est pas configuré (variables ZOHO_* absentes).");
    zoho ??= createZohoClient(config.zoho);
    return zoho;
  };
  const wrap = async <T>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (error) {
      if (error instanceof ZohoError || error instanceof McpError || error instanceof N8nError) {
        throw new Error(error.message);
      }
      throw error;
    }
  };

  return {
    listWorkflows: () => store.catalog(),
    startWorkflow: async (input) => {
      if (!config.n8n) {
        throw new Error("n8n n'est pas configuré (N8N_BASE_URL et secret de signature absents).");
      }
      return store.start({
        slug: input.slug,
        input: input.input,
        agentId: input.agentId,
        missionId: input.missionId,
      });
    },
    async getWorkflowRun({ agentId, runId }) {
      const run = await store.getRun(runId);
      // Un agent ne relit que ses propres exécutions.
      if (run.agent?.id !== agentId) return null;
      return {
        status: run.status,
        output: run.output ?? null,
        error: run.error,
        awaitingCallback: run.awaitingCallback,
      };
    },
    zohoSearch: ({ module, query, limit }) =>
      wrap(async () => {
        const trimmed = query.trim();
        const criteria = trimmed.includes("@")
          ? { email: trimmed }
          : /^\+?[\d\s().-]{6,}$/.test(trimmed)
            ? { phone: trimmed }
            : { word: trimmed };
        return zohoClient().crmSearch({
          module: module as "Leads" | "Contacts" | "Accounts" | "Deals" | "Tasks",
          ...criteria,
          limit,
        });
      }),
    zohoInvoices: (input) => wrap(async () => zohoClient().booksListInvoices(input)),
    zohoCreate: ({ module, record }) =>
      wrap(async () => {
        const created = await zohoClient().crmCreateRecord(
          module as "Leads" | "Contacts" | "Tasks",
          record,
        );
        return { id: created.id };
      }),
    async mcpListTools({ server }) {
      const resolved = await store.resolveMcp(server);
      const allowed = new Set(resolved.allowedTools);
      const read = new Set(resolved.readTools);
      const known = new Map(resolved.tools.map((t) => [t.name, t.description ?? ""]));
      return {
        server: resolved.slug,
        tools: [...allowed].sort().map((name) => ({
          name,
          description: known.get(name) ?? "",
          kind: read.has(name) ? ("read" as const) : ("action" as const),
        })),
      };
    },
    async mcpCall({ server, tool, args, kind }) {
      const resolved = await store.resolveMcp(server);
      if (!resolved.allowedTools.includes(tool)) {
        throw new Error(`L'outil « ${tool} » n'est pas autorisé sur le serveur « ${server} ».`);
      }
      const isRead = resolved.readTools.includes(tool);
      if (kind === "read" && !isRead) {
        throw new Error(
          `« ${tool} » est un outil d'action : utilise mcp_act (validation requise).`,
        );
      }
      if (kind === "action" && isRead) {
        throw new Error(`« ${tool} » est un outil de lecture : utilise mcp_read.`);
      }
      let bearerToken: string | undefined;
      if (resolved.secretName) {
        const secret = config.readVaultSecret
          ? await config.readVaultSecret("mcp", resolved.secretName)
          : null;
        if (!secret) {
          throw new Error(
            `Le secret « ${resolved.secretName} » du serveur MCP est introuvable dans le coffre.`,
          );
        }
        bearerToken = secret;
      }
      return wrap(async () => {
        const session = await openMcpSession({
          url: resolved.url,
          bearerToken,
          ...(config.mcpOptions ?? {}),
        });
        const result = await session.callTool(tool, args);
        return { text: result.text, isError: result.isError };
      });
    },
  };
}

/** Exécute une demande de workflow : appelle n8n (signé) puis enregistre le résultat ou attend le rappel. */
export function createWorkflowExecutor(deps: {
  store: ConnectorJobStore;
  config: IntegrationConfig;
  maxAttempts?: number;
}) {
  const { store, config } = deps;
  const maxAttempts = deps.maxAttempts ?? 3;
  let client: N8nClient | null = null;

  return async function execute(
    runId: string,
    trace: TraceSink,
  ): Promise<{ status: string; waiting?: boolean }> {
    const begin = await store.begin(runId);
    if (begin.skip) {
      await trace.info("workflow", `Exécution déjà terminée (${begin.status}) : rien à faire.`);
      return { status: begin.status ?? "skipped" };
    }
    if (!config.n8n) {
      const message =
        "n8n n'est pas configuré : renseigne N8N_BASE_URL et N8N_WEBHOOK_SIGNING_SECRET sur l'API.";
      await store.finish(runId, "failed", null, message);
      throw new OrchestrationError(message, false);
    }
    client ??= createN8nClient(config.n8n);
    const callbackUrl = config.n8n.apiPublicUrl
      ? `${config.n8n.apiPublicUrl.replace(/\/+$/, "")}/integrations/n8n/callback/${runId}`
      : null;
    await trace.info("workflow", `Appel de n8n (« ${begin.slug} », tentative ${begin.attempts}).`);
    try {
      const result = await client.trigger({
        path: begin.webhookPath!,
        runId,
        workflow: begin.slug!,
        input: begin.input ?? {},
        callbackUrl,
        timeoutMs: (begin.timeoutSeconds ?? 120) * 1000,
      });
      if (result.kind === "accepted") {
        if (!callbackUrl) {
          const message =
            "n8n a accepté la demande sans résultat, et API_PUBLIC_URL n'est pas définie : aucun rappel possible.";
          await store.finish(runId, "failed", null, message);
          return { status: "failed" };
        }
        await store.finish(runId, "waiting", null, null);
        await trace.info(
          "workflow",
          "n8n a accepté la demande : le résultat arrivera par rappel signé.",
        );
        return { status: "running", waiting: true };
      }
      await store.finish(runId, result.status, result.output, result.error);
      await trace.info("workflow", `Résultat reçu de n8n : ${result.status}.`);
      return { status: result.status };
    } catch (error) {
      const retryable = error instanceof N8nError ? error.retryable : false;
      const message = errorMessage(error);
      if (retryable && (begin.attempts ?? 1) < maxAttempts) {
        throw new OrchestrationError(message, true);
      }
      await store.finish(runId, "failed", null, message);
      throw new OrchestrationError(message, false);
    }
  };
}
