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

// ---------------------------------------------------------------------------
// Niveaux de permission (P61)
// ---------------------------------------------------------------------------
export const PERMISSION_LEVEL_VALUES = [1, 2, 3] as const;
export const permissionLevelSchema = z
  .object({
    level: z.number().int().min(1).max(3),
    slug: z.enum(["autonomous", "pdg_validation", "human_decision"]),
    label: z.string(),
    description: z.string(),
    requiresApproval: z.boolean(),
    requiresJustification: z.boolean(),
    requiresHuman: z.boolean(),
  })
  .meta({ id: "PermissionLevel" });
export type PermissionLevelInfo = z.infer<typeof permissionLevelSchema>;

/** Libellés courts, utilisables dans l'interface sans appel réseau. */
export const PERMISSION_LEVEL_LABELS: Record<1 | 2 | 3, string> = {
  1: "Niveau 1 · Autonome",
  2: "Niveau 2 · Validation du PDG",
  3: "Niveau 3 · Décision humaine",
};

export const APPROVAL_URGENCIES = ["critical", "high", "normal", "low"] as const;
export const approvalUrgencySchema = z.enum(APPROVAL_URGENCIES);
export type ApprovalUrgency = z.infer<typeof approvalUrgencySchema>;
export const APPROVAL_URGENCY_LABELS: Record<ApprovalUrgency, string> = {
  critical: "Critique",
  high: "Élevée",
  normal: "Normale",
  low: "Faible",
};

export const approvalVoteSchema = z
  .object({
    userId: z.uuid(),
    userName: z.string(),
    decision: z.enum(["approved", "rejected", "changes_requested"]),
    comment: z.string().nullable(),
    decidedAt: z.string(),
  })
  .meta({ id: "ApprovalVote" });
export type ApprovalVote = z.infer<typeof approvalVoteSchema>;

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
    /** Nom de l'outil proposé (`create_task`…), nul pour une décision ou une escalade. */
    actionTool: z.string().nullable(),
    proposedAction: z.record(z.string(), z.unknown()),
    level: z.number().int().min(2).max(3),
    urgency: approvalUrgencySchema,
    recommendation: z.string().nullable(),
    recommendedDecision: z.enum(["approve", "reject", "changes"]).nullable(),
    /** D'où vient la recommandation : l'agent, la simulation préalable, ou aucune. */
    recommendationSource: z.enum(["agent", "simulation", "none"]),
    requiredApprovals: z.number().int().min(1).max(3),
    designatedUserId: z.uuid().nullable(),
    designatedUserName: z.string().nullable(),
    votes: z.array(approvalVoteSchema),
    decisionComment: z.string().nullable(),
    decidedAt: z.string().nullable(),
    executedAt: z.string().nullable(),
    executionSummary: z.string().nullable(),
    executionError: z.string().nullable(),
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
  .object({
    /** `pending` : validation intermédiaire enregistrée, une autre personne doit encore se prononcer. */
    status: z.union([approvalStatusSchema, z.literal("pending")]),
    missionResumed: z.boolean(),
    executionQueued: z.boolean(),
    approvals: z.number().int(),
    required: z.number().int(),
    remaining: z.number().int(),
  })
  .meta({ id: "ApprovalDecisionResult" });
export type ApprovalDecisionResult = z.infer<typeof approvalDecisionResultSchema>;

// ---------------------------------------------------------------------------
// Règles de validation (P64)
// ---------------------------------------------------------------------------
export const approvalPolicySchema = z
  .object({
    capability: z.string(),
    capabilityName: z.string(),
    /** Niveau plancher de la capacité (jamais plus autonome que cela). */
    defaultLevel: z.number().int().min(1).max(3),
    requiredApprovals: z.number().int().min(1).max(3),
    designatedUserId: z.uuid().nullable(),
    designatedUserName: z.string().nullable(),
    note: z.string().nullable(),
    updatedAt: z.string().nullable(),
  })
  .meta({ id: "ApprovalPolicy" });
export type ApprovalPolicy = z.infer<typeof approvalPolicySchema>;
export const approverSchema = z
  .object({ id: z.uuid(), name: z.string(), role: z.string() })
  .meta({ id: "Approver" });
export const approvalRulesSchema = z
  .object({
    levels: z.array(permissionLevelSchema),
    policies: z.array(approvalPolicySchema),
    approvers: z.array(approverSchema),
  })
  .meta({ id: "ApprovalRules" });
export type ApprovalRules = z.infer<typeof approvalRulesSchema>;
export const approvalPolicyWriteSchema = z
  .object({
    requiredApprovals: z.number().int().min(1).max(3),
    designatedUserId: z.uuid().nullable().default(null),
    note: z.string().trim().max(500).nullable().default(null),
  })
  .meta({ id: "ApprovalPolicyWrite" });
export type ApprovalPolicyWrite = z.infer<typeof approvalPolicyWriteSchema>;

// ---------------------------------------------------------------------------
// Tableau de bord de sécurité / audit (P65)
// ---------------------------------------------------------------------------
export const AUDIT_DECISIONS = [
  "validated",
  "refused",
  "modification_requested",
  "pending",
  "executed",
] as const;
export const AUDIT_DECISION_LABELS: Record<(typeof AUDIT_DECISIONS)[number], string> = {
  validated: "Validée",
  refused: "Refusée",
  modification_requested: "Modification demandée",
  pending: "En attente",
  executed: "Exécutée",
};
export const AUDIT_OUTCOMES = ["success", "denied", "failed", "pending_approval"] as const;
export const AUDIT_OUTCOME_LABELS: Record<(typeof AUDIT_OUTCOMES)[number], string> = {
  success: "Réussie",
  denied: "Refusée",
  failed: "Échec",
  pending_approval: "En attente de validation",
};

const ACTION_PATTERN = /^[a-z_]+(\.[a-z_]+)*$/;
const isoDate = z.iso.datetime({ offset: true });

/** Filtres de consultation et d'export : tous validés, aucun texte libre n'atteint le SQL tel quel. */
export const auditFilterSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  agentId: z.uuid().optional(),
  actorType: z.enum(["user", "agent", "system", "integration"]).optional(),
  action: z.string().max(80).regex(ACTION_PATTERN, "Action invalide.").optional(),
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
  decision: z.enum(AUDIT_DECISIONS).optional(),
  level: z.coerce.number().int().min(1).max(3).optional(),
  missionId: z.uuid().optional(),
  approvalId: z.uuid().optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
export type AuditFilters = z.infer<typeof auditFilterSchema>;
export const auditQuerySchema = auditFilterSchema.extend({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditEventSchema = z
  .object({
    id: z.string(),
    occurredAt: z.string(),
    source: z.enum(["activity", "tool"]),
    actorType: z.string(),
    actorId: z.string().nullable(),
    actorName: z.string(),
    action: z.string(),
    outcome: z.string(),
    decision: z.string().nullable(),
    justification: z.string().nullable(),
    level: z.number().int().nullable(),
    missionId: z.string().nullable(),
    missionReference: z.string().nullable(),
    approvalId: z.string().nullable(),
    approvalReference: z.string().nullable(),
    details: z.record(z.string(), z.unknown()),
    rowHash: z.string().nullable(),
  })
  .meta({ id: "AuditEvent" });
export type AuditEvent = z.infer<typeof auditEventSchema>;
export const auditListSchema = z
  .object({ total: z.number().int(), items: z.array(auditEventSchema) })
  .meta({ id: "AuditList" });
export type AuditList = z.infer<typeof auditListSchema>;

export const auditIntegritySchema = z
  .object({
    intact: z.boolean(),
    checked: z.number().int(),
    brokenIds: z.array(z.number()),
    headHash: z.string().nullable(),
  })
  .meta({ id: "AuditIntegrity" });
export type AuditIntegrity = z.infer<typeof auditIntegritySchema>;

export const auditExportRecordSchema = z
  .object({
    format: z.enum(["csv", "json"]),
    filters: z.record(z.string(), z.unknown()).default({}),
    rows: z.number().int().min(0),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    truncated: z.boolean().default(false),
  })
  .meta({ id: "AuditExportRecordWrite" });
export type AuditExportRecord = z.infer<typeof auditExportRecordSchema>;

/** Nature de l'action, lisible par le PDG. */
export function describeAuditAction(action: string): string {
  const known: Record<string, string> = {
    "approval.requested": "Demande de validation",
    "approval.vote_recorded": "Validation intermédiaire",
    "approval.decided": "Décision du PDG",
    "approval.executed": "Action approuvée exécutée",
    "approval.execution_failed": "Échec d'exécution d'une action approuvée",
    "approval.cancelled": "Demande annulée",
    "approval.policy_changed": "Règle de validation modifiée",
    "agent.escalation_raised": "Blocage signalé par un agent",
    "audit.exported": "Export du journal d'audit",
    "users.role_changed": "Changement de rôle",
    "users.activation_changed": "Activation ou désactivation d'un compte",
    "files.downloaded": "Téléchargement d'un fichier",
    "killswitch.activated": "Arrêt d'urgence activé",
    "killswitch.released": "Arrêt d'urgence levé",
    "killswitch.blocked": "Appel bloqué par un arrêt d'urgence",
    "quota.exceeded": "Quota dépassé (appel refusé)",
    "quota.updated": "Quota modifié",
    "output.blocked": "Sortie d'agent bloquée",
    "output.flagged": "Sortie d'agent signalée",
    "output.rule_changed": "Règle de contrôle des sorties modifiée",
    "security.rate_limited": "Limite de requêtes dépassée",
    "security.abuse_blocked": "Adresse bloquée (abus)",
    "secrets.updated": "Secret chiffré enregistré",
    "secrets.deleted": "Secret supprimé",
    "secrets.rotated": "Secrets rechiffrés (rotation de clé)",
  };
  if (known[action]) return known[action];
  if (action.startsWith("tool.")) return `Outil « ${action.slice(5)} »`;
  return action;
}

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
