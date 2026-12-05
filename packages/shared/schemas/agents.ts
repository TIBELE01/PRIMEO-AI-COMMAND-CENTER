import { z } from "zod";
import { agentBehaviorSchema } from "./agent-behavior";

// ---------------------------------------------------------------------------
// Vocabulaire
// ---------------------------------------------------------------------------
export const AGENT_KINDS = ["director", "specialist"] as const;
export const agentKindSchema = z.enum(AGENT_KINDS);
export type AgentKind = z.infer<typeof agentKindSchema>;
export const AGENT_KIND_LABELS: Record<AgentKind, string> = {
  director: "Directeur",
  specialist: "Sous-agent",
};

export const AGENT_STATUSES = ["draft", "active", "paused", "retired"] as const;
export const agentStatusSchema = z.enum(AGENT_STATUSES);
export type AgentStatus = z.infer<typeof agentStatusSchema>;
export const AGENT_STATUS_LABELS: Record<AgentStatus, string> = {
  draft: "Brouillon",
  active: "Actif",
  paused: "En pause",
  retired: "Retiré",
};

/** 1 = action autonome · 2 = validation préalable du PDG · 3 = décision humaine. */
export const AUTONOMY_LEVELS = [1, 2, 3] as const;
export const autonomyLevelSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type AutonomyLevel = z.infer<typeof autonomyLevelSchema>;
export const AUTONOMY_LABELS: Record<AutonomyLevel, { label: string; description: string }> = {
  1: {
    label: "Autonome",
    description: "L'agent agit seul et rend compte après coup.",
  },
  2: {
    label: "Sous validation",
    description: "Chaque action sensible attend l'accord du PDG avant exécution.",
  },
  3: {
    label: "Décision humaine",
    description: "L'agent prépare et recommande ; le PDG décide et agit.",
  },
};

export const MODEL_PROVIDERS = ["anthropic", "openai", "deepseek"] as const;
export const modelProviderSchema = z.enum(MODEL_PROVIDERS);
export type ModelProvider = z.infer<typeof modelProviderSchema>;

export const OBJECTIVE_STATUSES = ["draft", "active", "achieved", "missed", "cancelled"] as const;
export const objectiveStatusSchema = z.enum(OBJECTIVE_STATUSES);
export type ObjectiveStatus = z.infer<typeof objectiveStatusSchema>;
export const OBJECTIVE_STATUS_LABELS: Record<ObjectiveStatus, string> = {
  draft: "Brouillon",
  active: "En cours",
  achieved: "Atteint",
  missed: "Manqué",
  cancelled: "Annulé",
};

// ---------------------------------------------------------------------------
// Agent
// ---------------------------------------------------------------------------
const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();

export const agentIndicatorsSchema = z.object({
  activeMissions: z.number().int(),
  completed30d: z.number().int(),
  failed30d: z.number().int(),
  costMonthUsd: z.number(),
  memoryEntries: z.number().int(),
  objectivesActive: z.number().int(),
  lastActivityAt: isoDateTime.nullable(),
});
export type AgentIndicators = z.infer<typeof agentIndicatorsSchema>;

export const agentSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    kind: agentKindSchema,
    status: agentStatusSchema,
    displayName: z.string(),
    title: z.string(),
    personality: z.string().nullable(),
    systemInstructions: z.string(),
    responsibilities: z.array(z.string()),
    departmentId: z.uuid(),
    departmentName: z.string().nullable(),
    supervisorAgentId: z.uuid().nullable(),
    modelProvider: modelProviderSchema,
    modelName: z.string(),
    autonomyLevel: autonomyLevelSchema,
    behavior: agentBehaviorSchema.optional(),
    maxDelegationDepth: z.number().int(),
    monthlyBudgetUsd: z.number().nullable(),
    configVersion: z.number().int(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ id: "Agent" });
export type Agent = z.infer<typeof agentSchema>;

export const agentSummarySchema = agentSchema
  .omit({ systemInstructions: true })
  .extend({ indicators: agentIndicatorsSchema })
  .meta({ id: "AgentSummary" });
export type AgentSummary = z.infer<typeof agentSummarySchema>;
export const agentSummaryListSchema = z.object({ items: z.array(agentSummarySchema) });

const displayName = z.string().trim().min(1, "Le nom est obligatoire.").max(120);
const title = z.string().trim().min(1, "La fonction est obligatoire.").max(160);
const personality = z.string().trim().max(4000);
const instructions = z
  .string()
  .trim()
  .min(20, "Les instructions système doivent être explicites (20 caractères minimum).")
  .max(20000);
const responsibilities = z.array(z.string().trim().min(1).max(300)).max(30);
const modelName = z.string().trim().min(1).max(120);

export const initialObjectiveSchema = z.object({
  title: z.string().trim().min(1, "Le titre est obligatoire.").max(200),
  description: z.string().trim().max(2000).nullish(),
  periodStart: isoDate,
  periodEnd: isoDate,
});
export type InitialObjective = z.infer<typeof initialObjectiveSchema>;

export const initialToolSchema = z.object({
  capabilityId: z.uuid(),
  authorizationLevel: autonomyLevelSchema.optional(),
});
export type InitialTool = z.infer<typeof initialToolSchema>;

/** Création : l'agent naît avec ses objectifs et ses outils, et passe `active` seulement s'il est complet. */
export const agentCreateSchema = z
  .object({
    kind: agentKindSchema.default("director"),
    departmentId: z.uuid(),
    supervisorAgentId: z.uuid().nullish(),
    displayName,
    title,
    personality: personality.nullish(),
    systemInstructions: instructions,
    responsibilities: responsibilities.default([]),
    modelProvider: modelProviderSchema.default("anthropic"),
    modelName: modelName.default("claude-sonnet-5-5"),
    autonomyLevel: autonomyLevelSchema.default(2),
    behavior: agentBehaviorSchema.optional(),
    maxDelegationDepth: z.number().int().min(0).max(5).default(2),
    monthlyBudgetUsd: z.number().min(0).max(1_000_000).nullish(),
    status: z.enum(["draft", "active"]).default("active"),
    objectives: z.array(initialObjectiveSchema).max(20).default([]),
    tools: z.array(initialToolSchema).max(100).default([]),
  })
  .meta({ id: "AgentCreate" });
export type AgentCreate = z.infer<typeof agentCreateSchema>;
export type AgentCreateInput = z.input<typeof agentCreateSchema>;

export const agentUpdateSchema = z
  .object({
    displayName,
    title,
    personality: personality.nullable(),
    systemInstructions: instructions,
    responsibilities,
    modelProvider: modelProviderSchema,
    modelName,
    autonomyLevel: autonomyLevelSchema,
    behavior: agentBehaviorSchema,
    maxDelegationDepth: z.number().int().min(0).max(5),
    monthlyBudgetUsd: z.number().min(0).max(1_000_000).nullable(),
    status: agentStatusSchema,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Aucune modification fournie.",
  })
  .meta({ id: "AgentUpdate" });
export type AgentUpdate = z.infer<typeof agentUpdateSchema>;

/** Nom → identifiant technique stable (a-z, 0-9, tirets). */
export function slugifyAgentName(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "agent";
}

// ---------------------------------------------------------------------------
// Objectifs
// ---------------------------------------------------------------------------
export const objectiveSchema = z
  .object({
    id: z.uuid(),
    agentId: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    status: objectiveStatusSchema,
    periodStart: isoDate,
    periodEnd: isoDate,
    createdAt: isoDateTime,
  })
  .meta({ id: "Objective" });
export type Objective = z.infer<typeof objectiveSchema>;
export const objectiveListSchema = z.object({ items: z.array(objectiveSchema) });

export const objectiveCreateSchema = initialObjectiveSchema
  .extend({ status: objectiveStatusSchema.default("active") })
  .refine((value) => value.periodEnd >= value.periodStart, {
    message: "La fin de période doit suivre le début.",
    path: ["periodEnd"],
  })
  .meta({ id: "ObjectiveCreate" });
export type ObjectiveCreate = z.infer<typeof objectiveCreateSchema>;

export const objectiveUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).nullable(),
    status: objectiveStatusSchema,
    periodStart: isoDate,
    periodEnd: isoDate,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "Aucune modification fournie." })
  .meta({ id: "ObjectiveUpdate" });
export type ObjectiveUpdate = z.infer<typeof objectiveUpdateSchema>;

// ---------------------------------------------------------------------------
// Outils autorisés (capacités)
// ---------------------------------------------------------------------------
export const capabilitySchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    category: z.string(),
    description: z.string(),
    defaultAuthorizationLevel: autonomyLevelSchema,
    isEnabled: z.boolean(),
  })
  .meta({ id: "Capability" });
export type Capability = z.infer<typeof capabilitySchema>;
export const capabilityListSchema = z.object({ items: z.array(capabilitySchema) });

export const agentToolSchema = z
  .object({
    id: z.uuid(),
    agentId: z.uuid(),
    capability: capabilitySchema,
    authorizationLevel: autonomyLevelSchema,
    grantedAt: isoDateTime,
    expiresAt: isoDateTime.nullable(),
  })
  .meta({ id: "AgentTool" });
export type AgentTool = z.infer<typeof agentToolSchema>;
export const agentToolListSchema = z.object({ items: z.array(agentToolSchema) });

export const agentToolGrantSchema = z
  .object({
    capabilityId: z.uuid(),
    authorizationLevel: autonomyLevelSchema.optional(),
    expiresAt: isoDateTime.nullish(),
  })
  .meta({ id: "AgentToolGrant" });
export type AgentToolGrant = z.infer<typeof agentToolGrantSchema>;

// ---------------------------------------------------------------------------
// Directions
// ---------------------------------------------------------------------------
export const departmentSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
  })
  .meta({ id: "Department" });
export type Department = z.infer<typeof departmentSchema>;
export const departmentListSchema = z.object({ items: z.array(departmentSchema) });

// ---------------------------------------------------------------------------
// Activité : missions, conversations, journal
// ---------------------------------------------------------------------------
export const agentMissionSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    title: z.string(),
    status: z.string(),
    priority: z.string(),
    progress: z.number(),
    role: z.string(),
    dueAt: isoDateTime.nullable(),
    updatedAt: isoDateTime,
  })
  .meta({ id: "AgentMission" });
export type AgentMission = z.infer<typeof agentMissionSchema>;
export const agentMissionListSchema = z.object({ items: z.array(agentMissionSchema) });

export const agentConversationSchema = z
  .object({
    id: z.uuid(),
    title: z.string().nullable(),
    kind: z.string(),
    status: z.string(),
    lastMessageAt: isoDateTime.nullable(),
    lastMessagePreview: z.string().nullable(),
  })
  .meta({ id: "AgentConversation" });
export type AgentConversation = z.infer<typeof agentConversationSchema>;
export const agentConversationListSchema = z.object({ items: z.array(agentConversationSchema) });

export const agentActivitySchema = z
  .object({
    id: z.number().int(),
    occurredAt: isoDateTime,
    action: z.string(),
    outcome: z.string(),
    entityType: z.string().nullable(),
    entityId: z.string().nullable(),
  })
  .meta({ id: "AgentActivity" });
export type AgentActivity = z.infer<typeof agentActivitySchema>;
export const agentActivityListSchema = z.object({ items: z.array(agentActivitySchema) });

export const agentActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
