import {
  createN8nClient,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from "@primeo/integrations/n8n";
import { openMcpSession, McpError } from "@primeo/integrations/mcp";
import { createZohoClient } from "@primeo/integrations/zoho";
import type { ConnectorJobStore, ConnectorStore } from "@primeo/integrations/supabase";
import type { IntegrationConfig } from "@primeo/orchestration";
import {
  AppError,
  connectorTestSchema,
  idParamsSchema,
  integrationsOverviewSchema,
  mcpServerSchema,
  mcpServerWriteSchema,
  workflowCallbackSchema,
  workflowDefinitionSchema,
  workflowDefinitionWriteSchema,
  workflowRunListSchema,
  workflowRunRequestSchema,
  workflowRunSchema,
  WORKFLOW_RUN_STATUSES,
  type PermissionCode,
} from "@primeo/shared";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { errorResponses, privateErrorResponses } from "../../core/responses";

export type ConnectorStoreFactory = (accessToken: string) => ConnectorStore;

const okSchema = z.object({ ok: z.literal(true) }).meta({ id: "IntegrationsOk" });
const idResultSchema = z.object({ id: z.uuid() }).meta({ id: "IntegrationsCreated" });
const slugParamsSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(60),
});
const runsQuerySchema = z.object({
  workflowId: z.uuid().optional(),
  status: z.enum(WORKFLOW_RUN_STATUSES).optional(),
  agentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
const callbackParamsSchema = z.object({ runId: z.uuid() });
const callbackResultSchema = z
  .object({ applied: z.boolean(), status: z.string() })
  .meta({ id: "WorkflowCallbackResult" });

const MAX_CALLBACK_BYTES = 200_000;

/**
 * Intégrations externes (P76–P77) : catalogue et exécutions des workflows n8n, rappel signé de n8n,
 * serveurs MCP, test des connecteurs. Les secrets (clés n8n, Zoho, jetons MCP) ne transitent jamais par
 * ces routes : ils viennent de l'environnement ou du coffre chiffré.
 */
export const registerIntegrationsRoutes: ApiModule<{
  createStore: ConnectorStoreFactory;
  /** Magasin à clé de service (rappel n8n, découverte MCP) ; `null` sans clé de service. */
  serviceStore: () => ConnectorJobStore | null;
  config: IntegrationConfig;
  vaultEnabled: () => boolean;
}> = (
  app,
  { requireUser, requirePermission },
  { createStore, serviceStore, config, vaultEnabled },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Intégrations"];
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const read = guard("integrations.read");
  const manage = guard("integrations.manage");
  const store = (request: { currentUser: { accessToken: string } | null }) =>
    createStore(request.currentUser!.accessToken);
  const needService = (): ConnectorJobStore => {
    const service = serviceStore();
    if (!service) {
      throw new AppError("dependency_unavailable", "Clé de service absente.", {
        userMessage: "Cette fonction nécessite la clé de service de l'API (SUPABASE_SECRET_KEY).",
      });
    }
    return service;
  };

  // ------------------------------------------------------------------ Aperçu
  app.get(
    "/integrations/overview",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Aperçu des intégrations",
        description:
          "État des connecteurs (n8n, Zoho, coffre), catalogue des workflows, activité des exécutions et serveurs MCP. Aucun secret n'est renvoyé.",
        security,
        response: { 200: integrationsOverviewSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const overview = await store(request).overview();
      const n8nHost = config.n8n ? new URL(config.n8n.baseUrl).host : null;
      return {
        ...overview,
        n8n: {
          configured: Boolean(config.n8n),
          baseUrlHost: n8nHost,
          detail: config.n8n
            ? config.n8n.apiPublicUrl
              ? null
              : "API_PUBLIC_URL absente : seuls les workflows à réponse immédiate fonctionnent."
            : "N8N_BASE_URL et N8N_WEBHOOK_SIGNING_SECRET sont à renseigner sur l'API.",
        },
        zoho: {
          configured: Boolean(config.zoho),
          dataCenter: config.zoho?.dataCenter ?? null,
          detail: config.zoho
            ? config.zoho.booksOrganizationId
              ? null
              : "ZOHO_BOOKS_ORGANIZATION_ID absent : les factures Zoho Books sont indisponibles."
            : "Variables ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET et ZOHO_REFRESH_TOKEN à renseigner.",
        },
        vault: {
          configured: vaultEnabled(),
          detail: vaultEnabled()
            ? null
            : "Coffre de secrets désactivé : les serveurs MCP à jeton ne peuvent pas être appelés.",
        },
      };
    },
  );

  app.post(
    "/integrations/n8n/test",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Tester la connexion à n8n",
        security,
        response: { 200: connectorTestSchema, ...privateErrorResponses() },
      },
    },
    async () => {
      if (!config.n8n) return { ok: false, message: "n8n n'est pas configuré." };
      return createN8nClient(config.n8n).health();
    },
  );

  app.post(
    "/integrations/zoho/test",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Tester la connexion à Zoho",
        description:
          "Obtient un jeton d'accès avec le jeton de rafraîchissement, puis lit l'organisation CRM.",
        security,
        response: { 200: connectorTestSchema, ...privateErrorResponses() },
      },
    },
    async () => {
      if (!config.zoho) return { ok: false, message: "Zoho n'est pas configuré." };
      return createZohoClient(config.zoho).check();
    },
  );

  // ------------------------------------------------------------------ Workflows
  app.get(
    "/integrations/workflows",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Catalogue des workflows",
        security,
        response: {
          200: z.object({ items: z.array(workflowDefinitionSchema) }),
          ...privateErrorResponses(),
        },
      },
    },
    async (request) => store(request).catalog(false),
  );

  app.post(
    "/integrations/workflows",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Déclarer un workflow n8n",
        description:
          "Associe un workflow du catalogue à son webhook n8n (`{N8N_BASE_URL}/webhook/{webhookPath}`) et aux champs attendus.",
        security,
        body: workflowDefinitionWriteSchema,
        response: { 201: idResultSchema, ...privateErrorResponses(400, 409) },
      },
    },
    async (request, reply) => {
      const id = await store(request).saveWorkflow(null, request.body);
      return reply.status(201).send({ id });
    },
  );

  app.put(
    "/integrations/workflows/:id",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Modifier un workflow n8n",
        security,
        params: idParamsSchema,
        body: workflowDefinitionWriteSchema,
        response: { 200: idResultSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => ({ id: await store(request).saveWorkflow(request.params.id, request.body) }),
  );

  app.delete(
    "/integrations/workflows/:id",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Supprimer un workflow n8n",
        description: "Refusé si des exécutions y sont rattachées : désactivez-le plutôt.",
        security,
        params: idParamsSchema,
        response: { 200: okSchema, ...privateErrorResponses(404, 409) },
      },
    },
    async (request) => {
      await store(request).deleteWorkflow(request.params.id);
      return { ok: true as const };
    },
  );

  app.post(
    "/integrations/workflows/:slug/run",
    {
      onRequest: manage,
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      schema: {
        tags,
        summary: "Lancer un workflow (essai du PDG)",
        description:
          "Met le workflow en file d'exécution (traité par le moteur de traitement). Les champs obligatoires et leurs types sont vérifiés.",
        security,
        params: slugParamsSchema,
        body: workflowRunRequestSchema,
        response: {
          202: z.object({ runId: z.uuid() }),
          ...privateErrorResponses(400, 404),
        },
      },
    },
    async (request, reply) => {
      if (!config.n8n) {
        throw new AppError("dependency_unavailable", "n8n non configuré.", {
          userMessage:
            "n8n n'est pas configuré : renseignez N8N_BASE_URL et N8N_WEBHOOK_SIGNING_SECRET sur l'API.",
        });
      }
      const run = await store(request).startRun(request.params.slug, request.body.input);
      return reply.status(202).send({ runId: run.runId });
    },
  );

  // ------------------------------------------------------------------ Exécutions
  app.get(
    "/integrations/runs",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Exécutions de workflows",
        security,
        querystring: runsQuerySchema,
        response: { 200: workflowRunListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => store(request).listRuns(request.query),
  );

  app.get(
    "/integrations/runs/:id",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Détail d'une exécution",
        security,
        params: idParamsSchema,
        response: { 200: workflowRunSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => store(request).getRun(request.params.id),
  );

  app.post(
    "/integrations/runs/:id/cancel",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Annuler une exécution",
        security,
        params: idParamsSchema,
        response: { 200: okSchema, ...privateErrorResponses(404, 409) },
      },
    },
    async (request) => {
      await store(request).cancelRun(request.params.id);
      return { ok: true as const };
    },
  );

  // ------------------------------------------------------------------ Serveurs MCP
  app.get(
    "/integrations/mcp-servers",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Serveurs MCP",
        security,
        response: {
          200: z.object({ items: z.array(mcpServerSchema) }),
          ...privateErrorResponses(),
        },
      },
    },
    async (request) => store(request).listMcpServers(),
  );

  app.post(
    "/integrations/mcp-servers",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Déclarer un serveur MCP",
        description:
          "HTTPS uniquement. Seuls les outils de la liste blanche sont appelables ; les outils « lecture » sont utilisables en autonomie, les autres exigent la capacité d'action. Le jeton Bearer vient du coffre (intégration « mcp »).",
        security,
        body: mcpServerWriteSchema,
        response: { 201: idResultSchema, ...privateErrorResponses(400, 409) },
      },
    },
    async (request, reply) => {
      const id = await store(request).saveMcpServer(null, request.body);
      return reply.status(201).send({ id });
    },
  );

  app.put(
    "/integrations/mcp-servers/:id",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Modifier un serveur MCP",
        security,
        params: idParamsSchema,
        body: mcpServerWriteSchema,
        response: { 200: idResultSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => ({
      id: await store(request).saveMcpServer(request.params.id, request.body),
    }),
  );

  app.delete(
    "/integrations/mcp-servers/:id",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Supprimer un serveur MCP",
        security,
        params: idParamsSchema,
        response: { 200: okSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      await store(request).deleteMcpServer(request.params.id);
      return { ok: true as const };
    },
  );

  app.post(
    "/integrations/mcp-servers/:id/discover",
    {
      onRequest: manage,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        tags,
        summary: "Découvrir les outils d'un serveur MCP",
        description:
          "Ouvre une session MCP (HTTPS public uniquement), liste les outils disponibles et met à jour le cache et l'état de santé du serveur.",
        security,
        params: idParamsSchema,
        response: { 200: connectorTestSchema, ...privateErrorResponses(404, 503) },
      },
    },
    async (request) => {
      const server = (await store(request).listMcpServers()).items.find(
        (s) => s.id === request.params.id,
      );
      if (!server) throw new AppError("not_found", "Serveur MCP introuvable.");
      const service = needService();
      try {
        const resolved = await service.resolveMcp(server.slug);
        let bearerToken: string | undefined;
        if (resolved.secretName) {
          const secret = config.readVaultSecret
            ? await config.readVaultSecret("mcp", resolved.secretName)
            : null;
          if (!secret) {
            throw new McpError(
              `Le secret « ${resolved.secretName} » est introuvable dans le coffre (intégration « mcp »).`,
              false,
            );
          }
          bearerToken = secret;
        }
        const session = await openMcpSession({
          url: resolved.url,
          bearerToken,
          ...(config.mcpOptions ?? {}),
        });
        const tools = await session.listTools();
        await service.recordMcpCheck(resolved.id, true, null, tools.slice(0, 100));
        const missing = resolved.allowedTools.filter((t) => !tools.some((x) => x.name === t));
        return {
          ok: true,
          message: `${tools.length} outil(s) disponible(s).${
            missing.length ? ` Autorisés mais absents du serveur : ${missing.join(", ")}.` : ""
          }`,
          details: { tools: tools.map((t) => t.name) },
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Erreur inconnue.";
        await service.recordMcpCheck(server.id, false, message, null).catch(() => undefined);
        return { ok: false, message };
      }
    },
  );

  // ------------------------------------------------------------------ Rappel signé de n8n
  // Route PUBLIQUE (appelée par n8n) : authentifiée uniquement par la signature HMAC du corps brut.
  // Contexte encapsulé : le corps JSON est lu en texte pour pouvoir vérifier la signature octet par octet.
  void app.register(async (instance) => {
    const scope = instance.withTypeProvider<ZodTypeProvider>();
    scope.addContentTypeParser(
      "application/json",
      { parseAs: "string", bodyLimit: MAX_CALLBACK_BYTES },
      (_request, body, done) => done(null, body),
    );
    scope.post(
      "/integrations/n8n/callback/:runId",
      {
        bodyLimit: MAX_CALLBACK_BYTES,
        config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
        schema: {
          tags,
          summary: "Rappel signé de n8n (fin d'un workflow)",
          description:
            "Public : authentifié par la signature HMAC-SHA256 (en-têtes `X-Primeo-Timestamp` et `X-Primeo-Signature: sha256=…`, calculée sur `{timestamp}.{corps brut}`, tolérance 5 minutes). Corps : `{ status: succeeded|failed, output?, error? }`.",
          params: callbackParamsSchema,
          response: { 200: callbackResultSchema, ...errorResponses(400, 401, 413, 503) },
        },
      },
      async (request) => {
        const secret = config.n8n?.signingSecret;
        if (!secret) {
          throw new AppError("dependency_unavailable", "n8n non configuré.", {
            userMessage: "Les rappels n8n ne sont pas activés sur cette API.",
          });
        }
        const raw = typeof request.body === "string" ? request.body : "";
        const header = (name: string) => {
          const value = request.headers[name];
          return Array.isArray(value) ? value[0] : value;
        };
        if (
          !verifySignature({
            secret,
            timestamp: header(TIMESTAMP_HEADER),
            signature: header(SIGNATURE_HEADER),
            body: raw,
          })
        ) {
          throw new AppError("unauthorized", "Signature de rappel invalide.", {
            userMessage: "Signature invalide.",
          });
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          throw new AppError("validation_error", "Corps JSON invalide.");
        }
        const callback = workflowCallbackSchema.safeParse(parsed);
        if (!callback.success) {
          throw new AppError("validation_error", "Rappel invalide.", {
            userMessage: "Le rappel doit contenir un statut « succeeded » ou « failed ».",
          });
        }
        const { status, output, error } = callback.data;
        return needService().finish(
          request.params.runId,
          status,
          output ?? null,
          status === "failed" ? (error ?? "Échec signalé par n8n.") : null,
        );
      },
    );
  });
};
