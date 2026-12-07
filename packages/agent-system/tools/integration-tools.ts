import { z } from "zod";
import type { ToolRegistry } from "./registry";
import type { AgentTool, DryRunReport } from "./types";

// ---------------------------------------------------------------------------
// Outils d'intégration externe (P76 : n8n · P77 : Zoho et MCP).
// Aucun accès direct : tout passe par les services injectés, qui appliquent les listes blanches,
// la signature des appels et le coffre de secrets. Les droits sont ceux de `agent_permissions`.
// ---------------------------------------------------------------------------
const unavailable = (what: string): DryRunReport => ({
  ok: false,
  summary: `${what} n'est pas disponible ici.`,
  effects: [],
});

const listWorkflows: AgentTool<
  Record<string, never>,
  {
    workflows: {
      slug: string;
      name: string;
      description: string;
      inputFields: { name: string; type: string; required?: boolean | undefined }[];
    }[];
  }
> = {
  name: "list_workflows",
  capability: "workflows.read",
  title: "Lister les workflows disponibles",
  description:
    "Liste les workflows n8n activés par le PDG (identifiant, description, champs attendus). À consulter avant d'en lancer un avec run_workflow.",
  effect: "read",
  input: z.object({}),
  output: z.object({
    workflows: z.array(
      z.object({
        slug: z.string(),
        name: z.string(),
        description: z.string(),
        inputFields: z.array(
          z.object({ name: z.string(), type: z.string(), required: z.boolean().optional() }),
        ),
      }),
    ),
  }),
  async execute(_input, { services }) {
    if (!services.listWorkflows) throw new Error("Les workflows ne sont pas disponibles ici.");
    return { workflows: await services.listWorkflows() };
  },
};

const runWorkflow: AgentTool<
  { workflow: string; input?: Record<string, unknown> | undefined },
  { runId: string; status: "queued" }
> = {
  name: "run_workflow",
  capability: "workflows.run",
  title: "Lancer un workflow n8n",
  description:
    "Déclenche un workflow n8n autorisé (ex. notification, synchronisation Zoho). L'exécution est différée : tu reçois un identifiant d'exécution, à relire ensuite avec get_workflow_result. Limite : 30 lancements par heure.",
  effect: "write",
  minLevel: 2,
  input: z.object({
    workflow: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .describe("Identifiant du workflow (list_workflows)."),
    input: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Données transmises au workflow, selon ses champs attendus."),
  }),
  output: z.object({ runId: z.uuid(), status: z.literal("queued") }),
  describeProposal: (input) => ({
    title: `Lancer le workflow « ${input.workflow} »`,
    summary: `Données transmises : ${JSON.stringify(input.input ?? {}).slice(0, 400)}`,
  }),
  async dryRun(input, { services }): Promise<DryRunReport> {
    if (!services.listWorkflows) return unavailable("Les workflows");
    const catalog = await services.listWorkflows();
    const found = catalog.find((w) => w.slug === input.workflow);
    if (!found) {
      return {
        ok: false,
        summary: `Workflow « ${input.workflow} » inconnu ou désactivé. Disponibles : ${
          catalog.map((w) => w.slug).join(", ") || "aucun"
        }.`,
        effects: [],
      };
    }
    const data = input.input ?? {};
    const missing = found.inputFields.filter((f) => f.required && data[f.name] == null);
    if (missing.length > 0) {
      return {
        ok: false,
        summary: `Champs obligatoires manquants : ${missing.map((f) => f.name).join(", ")}.`,
        effects: [],
      };
    }
    const effects = [`Mettrait le workflow « ${found.name} » en file d'exécution sur n8n.`];
    return { ok: true, summary: effects[0]!, effects };
  },
  async execute(input, { services, agentId, missionId }) {
    if (!services.startWorkflow) throw new Error("Les workflows ne sont pas disponibles ici.");
    const run = await services.startWorkflow({
      agentId,
      missionId,
      slug: input.workflow,
      input: input.input ?? {},
    });
    return { runId: run.runId, status: "queued" };
  },
};

const getWorkflowResult: AgentTool<
  { runId: string },
  { status: string; output: unknown; error: string | null; awaitingCallback: boolean }
> = {
  name: "get_workflow_result",
  capability: "workflows.result",
  title: "Lire le résultat d'un workflow",
  description:
    "Relit l'état et le résultat d'une exécution de workflow que tu as lancée (queued, running, succeeded, failed). Tant que l'état est queued ou running, le résultat n'est pas disponible.",
  effect: "read",
  input: z.object({ runId: z.uuid() }),
  output: z.object({
    status: z.string(),
    output: z.unknown(),
    error: z.string().nullable(),
    awaitingCallback: z.boolean(),
  }),
  async execute(input, { services, agentId }) {
    if (!services.getWorkflowRun) throw new Error("Les workflows ne sont pas disponibles ici.");
    const run = await services.getWorkflowRun({ agentId, runId: input.runId });
    if (!run) throw new Error("Exécution introuvable.");
    return run;
  },
};

const zohoSearch: AgentTool<
  { module: string; query: string; limit?: number | undefined },
  { count: number; records: Record<string, unknown>[] }
> = {
  name: "zoho_search",
  capability: "zoho.read",
  title: "Rechercher dans Zoho CRM",
  description:
    "Recherche en lecture seule dans Zoho CRM (modules Leads, Contacts, Accounts, Deals, Tasks) par mot, e-mail ou téléphone. 25 résultats au plus.",
  effect: "read",
  input: z.object({
    module: z.enum(["Leads", "Contacts", "Accounts", "Deals", "Tasks"]),
    query: z
      .string()
      .trim()
      .min(2)
      .max(200)
      .describe("Mot, adresse e-mail ou numéro de téléphone."),
    limit: z.number().int().min(1).max(25).optional(),
  }),
  output: z.object({
    count: z.number().int(),
    records: z.array(z.record(z.string(), z.unknown())),
  }),
  async execute(input, { services }) {
    if (!services.zohoSearch) throw new Error("Zoho n'est pas configuré.");
    return services.zohoSearch({
      module: input.module,
      query: input.query,
      limit: input.limit ?? 10,
    });
  },
};

const zohoInvoices: AgentTool<
  {
    status?: "sent" | "draft" | "overdue" | "paid" | "unpaid" | "partially_paid" | undefined;
    customerName?: string | undefined;
    limit?: number | undefined;
  },
  { count: number; invoices: Record<string, unknown>[] }
> = {
  name: "zoho_list_invoices",
  capability: "zoho.invoices",
  title: "Lister les factures Zoho Books",
  description:
    "Liste en lecture seule les factures de Zoho Books, filtrables par statut et par client. 25 résultats au plus.",
  effect: "read",
  input: z.object({
    status: z.enum(["sent", "draft", "overdue", "paid", "unpaid", "partially_paid"]).optional(),
    customerName: z.string().trim().min(2).max(120).optional(),
    limit: z.number().int().min(1).max(25).optional(),
  }),
  output: z.object({
    count: z.number().int(),
    invoices: z.array(z.record(z.string(), z.unknown())),
  }),
  async execute(input, { services }) {
    if (!services.zohoInvoices) throw new Error("Zoho Books n'est pas configuré.");
    return services.zohoInvoices({
      status: input.status,
      customerName: input.customerName,
      limit: input.limit ?? 10,
    });
  },
};

const zohoCreate: AgentTool<{ module: string; record: Record<string, unknown> }, { id: string }> = {
  name: "zoho_create_record",
  capability: "zoho.write",
  title: "Créer un enregistrement Zoho CRM",
  description:
    "Crée un prospect (Leads), un contact (Contacts) ou une tâche (Tasks) dans Zoho CRM. Champs usuels : Last_Name (obligatoire pour Leads et Contacts), Company, Email, Phone, Subject (Tasks). Soumis à validation selon ton niveau d'autonomie.",
  effect: "write",
  minLevel: 2,
  input: z.object({
    module: z.enum(["Leads", "Contacts", "Tasks"]),
    record: z
      .record(z.string(), z.union([z.string().max(500), z.number(), z.boolean()]))
      .refine((r) => Object.keys(r).length > 0 && Object.keys(r).length <= 30, "1 à 30 champs."),
  }),
  output: z.object({ id: z.string() }),
  describeProposal: (input) => ({
    title: `Créer un enregistrement Zoho (${input.module})`,
    summary: Object.entries(input.record)
      .slice(0, 8)
      .map(([k, v]) => `${k} : ${String(v)}`)
      .join(" · "),
  }),
  async dryRun(input, { services }): Promise<DryRunReport> {
    if (!services.zohoCreate) return unavailable("Zoho");
    const needsName = input.module !== "Tasks" && !input.record.Last_Name;
    const needsSubject = input.module === "Tasks" && !input.record.Subject;
    if (needsName || needsSubject) {
      return {
        ok: false,
        summary: needsName
          ? "Le champ Last_Name est obligatoire."
          : "Le champ Subject est obligatoire.",
        effects: [],
      };
    }
    const effects = [`Créerait un enregistrement dans Zoho CRM (${input.module}).`];
    return { ok: true, summary: effects[0]!, effects };
  },
  async execute(input, { services }) {
    if (!services.zohoCreate) throw new Error("Zoho n'est pas configuré.");
    return services.zohoCreate({ module: input.module, record: input.record });
  },
};

const mcpListTools: AgentTool<
  { server: string },
  { server: string; tools: { name: string; description: string; kind: "read" | "action" }[] }
> = {
  name: "mcp_list_tools",
  capability: "mcp.discover",
  title: "Lister les outils d'un serveur MCP",
  description:
    "Liste les outils d'un serveur MCP autorisé, limités à la liste blanche du PDG, avec leur catégorie : « read » (lecture, mcp_read) ou « action » (mcp_act).",
  effect: "read",
  input: z.object({ server: z.string().trim().min(1).max(60) }),
  output: z.object({
    server: z.string(),
    tools: z.array(
      z.object({
        name: z.string(),
        description: z.string(),
        kind: z.enum(["read", "action"]),
      }),
    ),
  }),
  async execute(input, { services }) {
    if (!services.mcpListTools) throw new Error("MCP n'est pas disponible ici.");
    return services.mcpListTools({ server: input.server });
  },
};

const mcpArgs = z
  .record(z.string(), z.unknown())
  .optional()
  .describe("Arguments de l'outil, selon son schéma.");

const mcpRead: AgentTool<
  { server: string; tool: string; arguments?: Record<string, unknown> | undefined },
  { text: string; isError: boolean }
> = {
  name: "mcp_read",
  capability: "mcp.read",
  title: "Appeler un outil MCP de lecture",
  description:
    "Appelle un outil MCP de LECTURE (classé « read » par le PDG) d'un serveur autorisé. Refusé pour un outil d'action.",
  effect: "read",
  input: z.object({
    server: z.string().trim().min(1).max(60),
    tool: z.string().trim().min(1).max(100),
    arguments: mcpArgs,
  }),
  output: z.object({ text: z.string(), isError: z.boolean() }),
  async execute(input, { services }) {
    if (!services.mcpCall) throw new Error("MCP n'est pas disponible ici.");
    return services.mcpCall({
      server: input.server,
      tool: input.tool,
      args: input.arguments ?? {},
      kind: "read",
    });
  },
};

const mcpAct: AgentTool<
  { server: string; tool: string; arguments?: Record<string, unknown> | undefined },
  { text: string; isError: boolean }
> = {
  name: "mcp_act",
  capability: "mcp.act",
  title: "Appeler un outil MCP d'action",
  description:
    "Appelle un outil MCP qui MODIFIE un système externe (autorisé par le PDG, hors outils de lecture). Soumis à validation selon ton niveau d'autonomie.",
  effect: "write",
  minLevel: 2,
  input: z.object({
    server: z.string().trim().min(1).max(60),
    tool: z.string().trim().min(1).max(100),
    arguments: mcpArgs,
  }),
  output: z.object({ text: z.string(), isError: z.boolean() }),
  describeProposal: (input) => ({
    title: `Action MCP : ${input.server} › ${input.tool}`,
    summary: `Arguments : ${JSON.stringify(input.arguments ?? {}).slice(0, 400)}`,
  }),
  async dryRun(input, { services }): Promise<DryRunReport> {
    if (!services.mcpListTools) return unavailable("MCP");
    const { tools } = await services.mcpListTools({ server: input.server });
    const tool = tools.find((t) => t.name === input.tool);
    if (!tool || tool.kind !== "action") {
      return {
        ok: false,
        summary: `« ${input.tool} » n'est pas un outil d'action autorisé sur ${input.server}.`,
        effects: [],
      };
    }
    const effects = [`Appellerait l'outil « ${input.tool} » du serveur MCP « ${input.server} ».`];
    return { ok: true, summary: effects[0]!, effects };
  },
  async execute(input, { services }) {
    if (!services.mcpCall) throw new Error("MCP n'est pas disponible ici.");
    return services.mcpCall({
      server: input.server,
      tool: input.tool,
      args: input.arguments ?? {},
      kind: "action",
    });
  },
};

/** Enregistre les outils d'intégration (n8n, Zoho, MCP) dans le registre. */
export function registerIntegrationTools(registry: ToolRegistry): ToolRegistry {
  return registry
    .register(listWorkflows)
    .register(runWorkflow)
    .register(getWorkflowResult)
    .register(zohoSearch)
    .register(zohoInvoices)
    .register(zohoCreate)
    .register(mcpListTools)
    .register(mcpRead)
    .register(mcpAct);
}
