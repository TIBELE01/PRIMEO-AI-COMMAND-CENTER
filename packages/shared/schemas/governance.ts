import { z } from "zod";

// ---------------------------------------------------------------------------
// Demandes de validation et escalades (P57)
// ---------------------------------------------------------------------------
export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "changes_requested",
  "expired",
  "cancelled",
  "executed",
] as const;
export const approvalStatusSchema = z.enum(APPROVAL_STATUSES);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;
export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: "En attente",
  approved: "Approuvée",
  rejected: "Refusée",
  changes_requested: "Modifications demandées",
  expired: "Expirée",
  cancelled: "Annulée",
  executed: "Exécutée",
};

export const BLOCKER_KIND_VALUES = [
  "ambiguous",
  "uncertain",
  "out_of_scope",
  "missing_information",
  "risk",
  "conflict",
] as const;
export const BLOCKER_KIND_LABELS: Record<(typeof BLOCKER_KIND_VALUES)[number], string> = {
  ambiguous: "Situation ambiguë",
  uncertain: "Incertitude",
  out_of_scope: "Hors périmètre",
  missing_information: "Information manquante",
  risk: "Risque",
  conflict: "Consignes contradictoires",
};

export const approvalSchema = z
  .object({
    id: z.uuid(),
    reference: z.string(),
    kind: z.enum(["escalation", "action"]),
    blockerKind: z.string().nullable(),
    status: approvalStatusSchema,
    title: z.string(),
    summary: z.string(),
    question: z.string().nullable(),
    options: z.array(z.string()),
    agentId: z.uuid(),
    agentName: z.string(),
    missionId: z.uuid().nullable(),
    missionReference: z.string().nullable(),
    capability: z.string().nullable(),
    proposedAction: z.record(z.string(), z.unknown()),
    decisionComment: z.string().nullable(),
    decidedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: "Approval" });
export type Approval = z.infer<typeof approvalSchema>;

export const approvalListQuerySchema = z.object({
  status: z.enum(["pending", "decided", "all"]).default("pending"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const approvalListSchema = z
  .object({ items: z.array(approvalSchema), pendingCount: z.number().int() })
  .meta({ id: "ApprovalList" });
export type ApprovalList = z.infer<typeof approvalListSchema>;

export const approvalDecisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected", "changes_requested"]),
    comment: z.string().trim().max(2000).optional(),
  })
  .meta({ id: "ApprovalDecisionWrite" });
export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;
export const approvalDecisionResultSchema = z
  .object({ status: approvalStatusSchema, missionResumed: z.boolean() })
  .meta({ id: "ApprovalDecisionResult" });
export type ApprovalDecisionResult = z.infer<typeof approvalDecisionResultSchema>;

// ---------------------------------------------------------------------------
// Exécution des outils (P56)
// ---------------------------------------------------------------------------
export const TOOL_EXECUTION_STATUSES = [
  "started",
  "ok",
  "error",
  "denied",
  "rate_limited",
  "pending_approval",
  "simulated",
  "simulation_failed",
] as const;
export const TOOL_EXECUTION_STATUS_LABELS: Record<
  (typeof TOOL_EXECUTION_STATUSES)[number],
  string
> = {
  started: "En cours",
  ok: "Réussi",
  error: "Erreur",
  denied: "Refusé",
  rate_limited: "Limite atteinte",
  pending_approval: "À valider",
  simulated: "Simulé",
  simulation_failed: "Simulation refusée",
};

export const toolExecutionSchema = z
  .object({
    id: z.number().int(),
    agentId: z.uuid().nullable(),
    agentName: z.string().nullable(),
    missionId: z.uuid().nullable(),
    tool: z.string(),
    capability: z.string(),
    effect: z.enum(["read", "write"]),
    mode: z.enum(["dry_run", "real"]),
    status: z.enum(TOOL_EXECUTION_STATUSES),
    input: z.record(z.string(), z.unknown()),
    resultSummary: z.string().nullable(),
    error: z.string().nullable(),
    durationMs: z.number().int().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: "ToolExecution" });
export type ToolExecution = z.infer<typeof toolExecutionSchema>;

export const toolExecutionListQuerySchema = z.object({
  status: z.enum(TOOL_EXECUTION_STATUSES).optional(),
  agentId: z.uuid().optional(),
  mode: z.enum(["dry_run", "real"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
});
export const toolLimitSchema = z
  .object({
    capability: z.string(),
    tool: z.string().nullable(),
    isEnabled: z.boolean(),
    maxPerMinute: z.number().int(),
    maxPerHour: z.number().int(),
    callsLastHour: z.number().int(),
    deniedLastDay: z.number().int(),
  })
  .meta({ id: "ToolLimit" });
export type ToolLimit = z.infer<typeof toolLimitSchema>;
export const toolLogSchema = z
  .object({ items: z.array(toolExecutionSchema), limits: z.array(toolLimitSchema) })
  .meta({ id: "ToolLog" });
export type ToolLog = z.infer<typeof toolLogSchema>;

export const toolLimitWriteSchema = z
  .object({
    maxPerMinute: z.number().int().min(1).max(600),
    maxPerHour: z.number().int().min(1).max(10_000),
    isEnabled: z.boolean(),
  })
  .refine((v) => v.maxPerMinute <= v.maxPerHour, {
    message: "La limite par minute ne peut pas dépasser la limite par heure.",
    path: ["maxPerMinute"],
  })
  .meta({ id: "ToolLimitWrite" });

export const toolSimulationInputSchema = z
  .object({
    agentId: z.uuid(),
    tool: z.string().min(1).max(64),
    arguments: z.record(z.string(), z.unknown()).default({}),
  })
  .meta({ id: "ToolSimulationWrite" });
export const toolSimulationResultSchema = z
  .object({
    status: z.enum(["simulated", "denied", "error", "ok", "pending_approval"]),
    tool: z.string(),
    message: z.string(),
    effects: z.array(z.string()),
    warnings: z.array(z.string()),
  })
  .meta({ id: "ToolSimulationResult" });
export type ToolSimulationResult = z.infer<typeof toolSimulationResultSchema>;

// ---------------------------------------------------------------------------
// Mémoire longue durée (P58)
// ---------------------------------------------------------------------------
export const KNOWLEDGE_SOURCE_LABELS: Record<string, string> = {
  conversation: "Conversation",
  mission: "Mission",
  decision: "Décision",
  document: "Document",
  memory: "Mémoire d'agent",
};
export const knowledgeHitSchema = z
  .object({
    id: z.number().int(),
    sourceType: z.string(),
    sourceId: z.string(),
    title: z.string(),
    content: z.string(),
    score: z.number(),
    vectorScore: z.number().optional(),
    textScore: z.number().optional(),
  })
  .meta({ id: "KnowledgeHit" });
export const knowledgeSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(500),
  agentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});
export const knowledgeSearchSchema = z
  .object({ items: z.array(knowledgeHitSchema) })
  .meta({ id: "KnowledgeSearch" });
export const knowledgeStatsSchema = z
  .object({
    sources: z.number().int(),
    chunks: z.number().int(),
    lastIndexedAt: z.string().nullable(),
    byType: z.record(z.string(), z.number().int()),
    embedder: z.string(),
  })
  .meta({ id: "KnowledgeStats" });
export type KnowledgeStats = z.infer<typeof knowledgeStatsSchema>;
export type KnowledgeHitView = z.infer<typeof knowledgeHitSchema>;

// ---------------------------------------------------------------------------
// Coordination multi-agents (P59)
// ---------------------------------------------------------------------------
export const EXCHANGE_KIND_LABELS: Record<string, string> = {
  assignment: "Consigne",
  question: "Question",
  answer: "Réponse",
  report: "Compte rendu",
  handoff: "Passation",
  decision: "Décision",
};
export const missionCoordinationSchema = z
  .object({
    limits: z.record(z.string(), z.number()),
    team: z.array(
      z.object({
        agentId: z.uuid(),
        name: z.string(),
        title: z.string(),
        role: z.enum(["lead", "contributor", "reviewer"]),
        sent: z.number().int(),
      }),
    ),
    total: z.number().int(),
    exchanges: z.array(
      z.object({
        id: z.number().int(),
        kind: z.string(),
        subject: z.string(),
        content: z.string(),
        depth: z.number().int(),
        replyToId: z.number().int().nullable(),
        createdAt: z.string(),
        from: z.object({ id: z.uuid(), name: z.string() }),
        to: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      }),
    ),
  })
  .meta({ id: "MissionCoordination" });
export type MissionCoordination = z.infer<typeof missionCoordinationSchema>;

// ---------------------------------------------------------------------------
// Coûts IA (P60)
// ---------------------------------------------------------------------------
export const aiBudgetSchema = z
  .object({
    monthStart: z.string(),
    budgetUsd: z.number(),
    spentUsd: z.number(),
    percent: z.number().nullable(),
    alertPercent: z.number(),
    hardStop: z.boolean(),
    warning: z.boolean(),
    exceeded: z.boolean(),
    projectedUsd: z.number().optional(),
  })
  .meta({ id: "AiBudget" });
export type AiBudget = z.infer<typeof aiBudgetSchema>;
export const aiPriceSchema = z
  .object({
    provider: z.string(),
    model: z.string(),
    input_per_million: z.number(),
    output_per_million: z.number(),
    note: z.string().nullable(),
    source_url: z.string().nullable(),
    verified_at: z.string().nullable(),
  })
  .meta({ id: "AiPrice" });
export type AiPrice = z.infer<typeof aiPriceSchema>;
export const aiCostsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
});
export const aiCostsOverviewSchema = z
  .object({
    budget: aiBudgetSchema,
    periodDays: z.number().int(),
    totals: z.object({
      calls: z.number().int(),
      failedCalls: z.number().int(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      costUsd: z.number(),
      unpricedCalls: z.number().int(),
      avgLatencyMs: z.number(),
    }),
    monthToDateUsd: z.number(),
    daily: z.array(
      z.object({ day: z.string(), costUsd: z.number(), calls: z.number(), tokens: z.number() }),
    ),
    byModel: z.array(
      z.object({
        provider: z.string(),
        model: z.string(),
        calls: z.number(),
        inputTokens: z.number(),
        outputTokens: z.number(),
        costUsd: z.number(),
        priced: z.boolean(),
      }),
    ),
    byAgent: z.array(
      z.object({
        agentId: z.string().nullable(),
        name: z.string(),
        calls: z.number(),
        tokens: z.number(),
        costUsd: z.number(),
      }),
    ),
    byOperation: z.array(
      z.object({ operation: z.string(), calls: z.number(), costUsd: z.number() }),
    ),
    topMissions: z.array(
      z.object({
        missionId: z.string(),
        reference: z.string(),
        title: z.string(),
        calls: z.number(),
        costUsd: z.number(),
      }),
    ),
    prices: z.array(aiPriceSchema),
  })
  .meta({ id: "AiCostsOverview" });
export type AiCostsOverview = z.infer<typeof aiCostsOverviewSchema>;
export const aiPriceWriteSchema = z
  .object({
    provider: z.string().trim().min(1).max(60),
    model: z.string().trim().min(1).max(120),
    inputPerMillion: z.number().min(0).max(100_000),
    outputPerMillion: z.number().min(0).max(100_000),
    note: z.string().trim().max(300).optional(),
  })
  .meta({ id: "AiPriceWrite" });
