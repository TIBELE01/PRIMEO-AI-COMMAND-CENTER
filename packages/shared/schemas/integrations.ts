import { z } from "zod";

// ---------------------------------------------------------------------------
// Intégrations externes : workflows n8n (P76), serveurs MCP et Zoho (P77).
// Les schémas décrivent ce que renvoient les fonctions SQL et l'API ; aucun secret n'y figure.
// ---------------------------------------------------------------------------
const id = z.uuid();
const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Lettres minuscules, chiffres et tirets.")
  .max(60);

// ------------------------------------------------------------------ Workflows n8n
export const WORKFLOW_FIELD_TYPES = ["string", "number", "boolean"] as const;
export const workflowFieldSchema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/),
  type: z.enum(WORKFLOW_FIELD_TYPES),
  required: z.boolean().optional(),
  description: z.string().max(300).optional(),
});
export type WorkflowField = z.infer<typeof workflowFieldSchema>;

export const workflowDefinitionSchema = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  webhookPath: z.string(),
  inputFields: z.array(workflowFieldSchema),
  timeoutSeconds: z.number().int(),
  isEnabled: z.boolean(),
  createdAt: z.string(),
});
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

export const workflowDefinitionWriteSchema = z
  .object({
    slug,
    name: z.string().trim().min(3).max(120),
    description: z.string().trim().min(10).max(1000),
    webhookPath: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_/-]{0,119}$/, "Chemin de webhook n8n invalide.")
      .refine((v) => !v.includes(".."), "Chemin de webhook n8n invalide."),
    inputFields: z.array(workflowFieldSchema).max(20).default([]),
    timeoutSeconds: z.number().int().min(5).max(900).default(120),
    isEnabled: z.boolean().default(true),
  })
  .meta({ id: "WorkflowDefinitionWrite" });
export type WorkflowDefinitionWrite = z.infer<typeof workflowDefinitionWriteSchema>;

export const WORKFLOW_RUN_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export const workflowRunStatusSchema = z.enum(WORKFLOW_RUN_STATUSES);
export type WorkflowRunStatus = z.infer<typeof workflowRunStatusSchema>;
export const WORKFLOW_RUN_STATUS_LABELS: Record<WorkflowRunStatus, string> = {
  queued: "En file",
  running: "En cours",
  succeeded: "Réussi",
  failed: "Échec",
  cancelled: "Annulé",
};

export const workflowRunSchema = z.object({
  id,
  status: workflowRunStatusSchema,
  workflowId: id,
  workflow: z.object({ slug: z.string(), name: z.string() }).nullable(),
  agent: z.object({ id, name: z.string() }).nullable(),
  missionId: id.nullable(),
  jobId: id.nullable(),
  attempts: z.number().int(),
  awaitingCallback: z.boolean(),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  input: z.record(z.string(), z.unknown()).optional(),
  output: z.unknown().optional(),
});
export type WorkflowRun = z.infer<typeof workflowRunSchema>;

export const workflowRunListSchema = z.object({
  total: z.number().int(),
  items: z.array(workflowRunSchema),
});
export type WorkflowRunList = z.infer<typeof workflowRunListSchema>;

export const workflowRunRequestSchema = z
  .object({ input: z.record(z.string(), z.unknown()).default({}) })
  .meta({ id: "WorkflowRunRequest" });
export type WorkflowRunRequest = z.infer<typeof workflowRunRequestSchema>;

/** Corps du rappel signé envoyé par n8n quand un workflow asynchrone se termine. */
export const workflowCallbackSchema = z
  .object({
    status: z.enum(["succeeded", "failed"]),
    output: z.unknown().optional(),
    error: z.string().max(2000).optional(),
  })
  .meta({ id: "WorkflowCallback" });
export type WorkflowCallback = z.infer<typeof workflowCallbackSchema>;

// ------------------------------------------------------------------ MCP
export const mcpToolInfoSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});
export type McpToolInfo = z.infer<typeof mcpToolInfoSchema>;

export const mcpServerSchema = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  url: z.string(),
  hasSecret: z.boolean(),
  secretName: z.string().nullable(),
  allowedTools: z.array(z.string()),
  readTools: z.array(z.string()),
  isEnabled: z.boolean(),
  tools: z.array(mcpToolInfoSchema),
  lastCheckAt: z.string().nullable(),
  lastStatus: z.enum(["ok", "error"]).nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
});
export type McpServer = z.infer<typeof mcpServerSchema>;

export const mcpServerWriteSchema = z
  .object({
    slug,
    name: z.string().trim().min(3).max(120),
    url: z
      .url({ protocol: /^https$/ })
      .max(500)
      .describe("Adresse HTTPS du serveur MCP (transport Streamable HTTP)."),
    secretName: z
      .string()
      .regex(/^[a-z0-9]+(_[a-z0-9]+)*$/)
      .optional()
      .describe("Nom du secret du coffre (intégration « mcp ») portant le jeton Bearer."),
    allowedTools: z
      .array(z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/))
      .max(100)
      .default([]),
    readTools: z
      .array(z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/))
      .max(100)
      .default([]),
    isEnabled: z.boolean().default(true),
  })
  .meta({ id: "McpServerWrite" });
export type McpServerWrite = z.infer<typeof mcpServerWriteSchema>;

// ------------------------------------------------------------------ Aperçu
export const connectorStatusSchema = z.object({
  configured: z.boolean(),
  detail: z.string().nullable(),
});
export const integrationsOverviewSchema = z.object({
  n8n: connectorStatusSchema.extend({ baseUrlHost: z.string().nullable() }),
  zoho: connectorStatusSchema.extend({ dataCenter: z.string().nullable() }),
  vault: connectorStatusSchema,
  workflows: z.array(workflowDefinitionSchema),
  runs: z.object({
    running: z.number().int(),
    failed24h: z.number().int(),
    succeeded24h: z.number().int(),
  }),
  mcpServers: z.array(mcpServerSchema),
});
export type IntegrationsOverview = z.infer<typeof integrationsOverviewSchema>;

export const connectorTestSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type ConnectorTest = z.infer<typeof connectorTestSchema>;
