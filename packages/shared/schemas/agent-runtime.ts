import { z } from "zod";
import { agentBehaviorSchema } from "./agent-behavior";
import { agentActivitySchema, autonomyLevelSchema } from "./agents";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Aperçu du prompt système
// ---------------------------------------------------------------------------
export const promptSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
});
export const promptPreviewSchema = z
  .object({
    prompt: z.string(),
    sections: z.array(promptSectionSchema),
    estimatedTokens: z.number().int(),
  })
  .meta({ id: "PromptPreview" });
export type PromptPreview = z.infer<typeof promptPreviewSchema>;

/** Valeurs en cours d'édition (non enregistrées) dont on veut voir le prompt final. */
export const promptDraftSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(160),
    departmentName: z.string().max(160).nullish(),
    personality: z.string().max(4000).nullish(),
    systemInstructions: z.string().max(20000),
    responsibilities: z.array(z.string().max(300)).max(30).default([]),
    autonomyLevel: autonomyLevelSchema.default(2),
    behavior: agentBehaviorSchema.default({}),
    toolSlugs: z.array(z.string()).max(100).default([]),
  })
  .meta({ id: "PromptDraft" });
export type PromptDraft = z.infer<typeof promptDraftSchema>;

// ---------------------------------------------------------------------------
// Bibliothèque de personnalités et modèles
// ---------------------------------------------------------------------------
export const TEMPLATE_KINDS = ["personality", "instructions"] as const;
export const templateKindSchema = z.enum(TEMPLATE_KINDS);
export type TemplateKind = z.infer<typeof templateKindSchema>;

export const agentTemplateSchema = z
  .object({
    /** Identifiant stable : slug pour un modèle intégré, UUID pour un modèle du PDG. */
    id: z.string(),
    kind: templateKindSchema,
    name: z.string(),
    description: z.string().nullable(),
    content: z.string(),
    builtin: z.boolean(),
    /** Réglages de comportement conseillés avec cette personnalité. */
    behavior: agentBehaviorSchema.nullable(),
  })
  .meta({ id: "AgentTemplate" });
export type AgentTemplate = z.infer<typeof agentTemplateSchema>;
export const agentTemplateListSchema = z.object({ items: z.array(agentTemplateSchema) });
export const templateListQuerySchema = z.object({ kind: templateKindSchema.optional() });

export const agentTemplateCreateSchema = z
  .object({
    kind: templateKindSchema,
    name: z.string().trim().min(1, "Le nom est obligatoire.").max(120),
    description: z.string().trim().max(500).nullish(),
    content: z.string().trim().min(1, "Le contenu est obligatoire.").max(20000),
  })
  .meta({ id: "AgentTemplateCreate" });
export type AgentTemplateCreate = z.infer<typeof agentTemplateCreateSchema>;

// ---------------------------------------------------------------------------
// Outils (registre)
// ---------------------------------------------------------------------------
export const toolDescriptorSchema = z
  .object({
    name: z.string(),
    capability: z.string(),
    title: z.string(),
    description: z.string(),
    effect: z.enum(["read", "write"]),
    inputSchema: z.record(z.string(), z.unknown()),
    outputSchema: z.record(z.string(), z.unknown()),
  })
  .meta({ id: "ToolDescriptor" });
export type ToolDescriptor = z.infer<typeof toolDescriptorSchema>;
export const toolDescriptorListSchema = z.object({ items: z.array(toolDescriptorSchema) });

// ---------------------------------------------------------------------------
// Invocation (P26)
// ---------------------------------------------------------------------------
export const invokeRequestSchema = z
  .object({
    message: z.string().trim().min(1, "Le message est vide.").max(20000),
    conversationId: z.uuid().optional(),
    missionId: z.uuid().optional(),
    /** Fichiers déjà déposés (module Fichiers) à joindre au message. */
    attachmentIds: z.array(z.uuid()).max(5).optional(),
  })
  .meta({ id: "InvokeRequest" });
export type InvokeRequest = z.infer<typeof invokeRequestSchema>;

export const toolCallReportSchema = z.object({
  tool: z.string(),
  status: z.enum(["ok", "error", "pending_approval", "denied", "simulated"]),
  summary: z.string(),
});
export type ToolCallReport = z.infer<typeof toolCallReportSchema>;

export const invokeResultSchema = z
  .object({
    conversationId: z.uuid(),
    userMessageId: z.uuid(),
    messageId: z.uuid(),
    reply: z.string(),
    model: z.string(),
    finishReason: z.string(),
    rounds: z.number().int(),
    usage: z.object({ inputTokens: z.number().int(), outputTokens: z.number().int() }),
    /** Durée totale de l'invocation (tous les appels au modèle et aux outils). */
    durationMs: z.number().int().nonnegative(),
    toolCalls: z.array(toolCallReportSchema),
    memoryEntriesUsed: z.number().int(),
    contextTokens: z.number().int(),
  })
  .meta({ id: "InvokeResult" });
export type InvokeResult = z.infer<typeof invokeResultSchema>;

export const conversationMessageSchema = z.object({
  id: z.uuid(),
  senderType: z.enum(["user", "agent", "system", "integration"]),
  content: z.string(),
  createdAt: isoDateTime,
});
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;
export const conversationMessageListSchema = z.object({
  items: z.array(conversationMessageSchema),
});

// ---------------------------------------------------------------------------
// Historique d'activité filtré (P29)
// ---------------------------------------------------------------------------
export const ACTIVITY_TYPES = ["message", "mission", "tool", "decision", "other"] as const;
export const activityTypeSchema = z.enum(ACTIVITY_TYPES);
export type ActivityType = z.infer<typeof activityTypeSchema>;
export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  message: "Messages envoyés",
  mission: "Missions exécutées",
  tool: "Outils appelés",
  decision: "Décisions proposées",
  other: "Autres actions",
};
export const ACTIVITY_OUTCOMES = ["success", "failed", "denied", "pending_approval"] as const;

export const activityQuerySchema = z.object({
  type: activityTypeSchema.optional(),
  outcome: z.enum(ACTIVITY_OUTCOMES).optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  /** Pagination par curseur : renvoie les entrées d'identifiant strictement inférieur. */
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ActivityQuery = z.input<typeof activityQuerySchema>;

export const activityPageSchema = z.object({
  items: z.array(agentActivitySchema),
  nextBefore: z.number().int().nullable(),
});
export type ActivityPage = z.infer<typeof activityPageSchema>;

/** Type d'une action (message, mission, outil, décision) d'après son nom. */
export function activityTypeOf(action: string): ActivityType {
  if (action.startsWith("agent.message_")) return "message";
  if (action.startsWith("agent.mission_")) return "mission";
  if (action.startsWith("agent.tool_")) return "tool";
  if (action.startsWith("agent.decision_")) return "decision";
  return "other";
}

/** Préfixes d'action par type, pour filtrer côté base. */
export const ACTIVITY_PREFIXES: Record<Exclude<ActivityType, "other">, string> = {
  message: "agent.message_",
  mission: "agent.mission_",
  tool: "agent.tool_",
  decision: "agent.decision_",
};

// ---------------------------------------------------------------------------
// Amorçage des directions (P30)
// ---------------------------------------------------------------------------
export const bootstrapReportSchema = z
  .object({
    created: z.array(
      z.object({ slug: z.string(), displayName: z.string(), department: z.string() }),
    ),
    skipped: z.array(z.object({ slug: z.string(), reason: z.string() })),
    failed: z.array(z.object({ slug: z.string(), reason: z.string() })),
  })
  .meta({ id: "BootstrapReport" });
export type BootstrapReport = z.infer<typeof bootstrapReportSchema>;

// ---------------------------------------------------------------------------
// Jeux de données consultables par l'outil `database_query` (liste blanche, lecture seule)
// ---------------------------------------------------------------------------
export interface QueryableDataset {
  table: string;
  description: string;
  columns: string;
  /** Filtres d'égalité autorisés (colonne → description). */
  filters: Record<string, string>;
  orderBy: string;
}

export const QUERYABLE_DATASETS = {
  missions: {
    table: "missions",
    description: "Missions : référence, titre, statut, priorité, avancement, échéance.",
    columns: "id, reference, title, status, priority, progress, due_at, result_summary, updated_at",
    filters: { status: "statut", priority: "priorité" },
    orderBy: "updated_at",
  },
  objectives: {
    table: "objectives",
    description: "Objectifs des agents : titre, statut, période.",
    columns: "id, agent_id, title, description, status, period_start, period_end",
    filters: { status: "statut", agent_id: "identifiant de l'agent" },
    orderBy: "period_end",
  },
  approvals: {
    table: "approval_requests",
    description: "Demandes de validation adressées au PDG.",
    columns:
      "id, reference, title, summary, status, authorization_level, requested_by_agent_id, created_at",
    filters: { status: "statut", requested_by_agent_id: "identifiant de l'agent demandeur" },
    orderBy: "created_at",
  },
  agents: {
    table: "agents",
    description: "Agents IA : nom, fonction, statut, direction.",
    columns: "id, slug, kind, status, display_name, title, department_id",
    filters: { status: "statut", kind: "type (director | specialist)" },
    orderBy: "display_name",
  },
  reports: {
    table: "reports",
    description: "Rapports : titre, type, statut, résumé, période.",
    columns: "id, report_type, status, title, summary, period_start, period_end, published_at",
    filters: { status: "statut", report_type: "type de rapport" },
    orderBy: "created_at",
  },
  kpis: {
    table: "kpis",
    description: "Indicateurs de performance : nom, unité, cible.",
    columns: "id, slug, name, description, unit, direction, target_value, is_active",
    filters: { is_active: "true | false" },
    orderBy: "name",
  },
} as const satisfies Record<string, QueryableDataset>;
export type DatasetName = keyof typeof QUERYABLE_DATASETS;
export const DATASET_NAMES = Object.keys(QUERYABLE_DATASETS) as [DatasetName, ...DatasetName[]];
