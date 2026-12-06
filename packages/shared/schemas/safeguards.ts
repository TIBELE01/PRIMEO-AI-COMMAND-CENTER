import { z } from "zod";

// ---------------------------------------------------------------------------
// Arrêt d'urgence (P67)
// ---------------------------------------------------------------------------
export const KILL_SWITCH_SCOPES = ["agent", "department", "system"] as const;
export const killSwitchScopeSchema = z.enum(KILL_SWITCH_SCOPES);
export type KillSwitchScope = z.infer<typeof killSwitchScopeSchema>;
export const KILL_SWITCH_SCOPE_LABELS: Record<KillSwitchScope, string> = {
  agent: "Un agent",
  department: "Une direction",
  system: "Tout le système",
};

export const killSwitchActivateSchema = z
  .object({
    scope: killSwitchScopeSchema,
    /** Identifiant de l'agent ou de la direction ; absent pour tout le système. */
    targetId: z.uuid().optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .refine((v) => (v.scope === "system") === (v.targetId === undefined), {
    message: "Une cible est requise pour un agent ou une direction, et interdite pour le système.",
    path: ["targetId"],
  })
  .meta({ id: "KillSwitchActivateWrite" });
export type KillSwitchActivate = z.infer<typeof killSwitchActivateSchema>;

export const killSwitchReleaseSchema = z
  .object({ reason: z.string().trim().min(3).max(500) })
  .meta({ id: "KillSwitchReleaseWrite" });
export type KillSwitchRelease = z.infer<typeof killSwitchReleaseSchema>;

export const killSwitchSchema = z
  .object({
    id: z.uuid(),
    scope: killSwitchScopeSchema,
    targetId: z.uuid().nullable(),
    targetName: z.string().nullable(),
    reason: z.string(),
    activatedAt: z.string(),
    activatedByName: z.string().nullable(),
    releasedAt: z.string().nullable(),
    releaseReason: z.string().nullable(),
    releasedByName: z.string().nullable(),
  })
  .meta({ id: "KillSwitch" });
export type KillSwitch = z.infer<typeof killSwitchSchema>;

export const blockedAttemptSchema = z
  .object({
    id: z.number(),
    occurredAt: z.string(),
    agentId: z.uuid().nullable(),
    agentName: z.string().nullable(),
    code: z.string(),
    message: z.string(),
  })
  .meta({ id: "BlockedAttempt" });

export const killSwitchStatusSchema = z
  .object({
    systemHalted: z.boolean(),
    active: z.array(killSwitchSchema),
    history: z.array(killSwitchSchema),
    blocked: z.array(blockedAttemptSchema),
  })
  .meta({ id: "KillSwitchStatus" });
export type KillSwitchStatus = z.infer<typeof killSwitchStatusSchema>;

export const killSwitchActivationResultSchema = z
  .object({ id: z.uuid(), requeuedJobs: z.number() })
  .meta({ id: "KillSwitchActivationResult" });
export type KillSwitchActivationResult = z.infer<typeof killSwitchActivationResultSchema>;

// ---------------------------------------------------------------------------
// Quotas par agent (P68)
// ---------------------------------------------------------------------------
const limitValue = z.number().nullable();
export const quotaLimitsSchema = z
  .object({
    callsPerHour: limitValue,
    toolCallsPerHour: limitValue,
    activeMissions: limitValue,
    dailyBudgetUsd: limitValue,
  })
  .meta({ id: "QuotaLimits" });
export type QuotaLimits = z.infer<typeof quotaLimitsSchema>;

export const quotaAgentSchema = z
  .object({
    agentId: z.uuid(),
    name: z.string(),
    department: z.string(),
    status: z.string(),
    halted: z.boolean(),
    overrides: quotaLimitsSchema,
    limits: quotaLimitsSchema,
    usage: z.object({
      callsLastHour: z.number(),
      toolCallsLastHour: z.number(),
      activeMissions: z.number(),
      spendTodayUsd: z.number(),
    }),
    violations24h: z.number(),
  })
  .meta({ id: "QuotaAgent" });
export type QuotaAgent = z.infer<typeof quotaAgentSchema>;

export const quotaViolationSchema = z
  .object({
    id: z.number(),
    occurredAt: z.string(),
    agentId: z.uuid().nullable(),
    agentName: z.string().nullable(),
    code: z.string(),
    limit: z.number().nullable(),
    current: z.number().nullable(),
    message: z.string(),
  })
  .meta({ id: "QuotaViolation" });

export const quotaOverviewSchema = z
  .object({
    defaults: quotaLimitsSchema,
    agents: z.array(quotaAgentSchema),
    violations: z.array(quotaViolationSchema),
  })
  .meta({ id: "QuotaOverview" });
export type QuotaOverview = z.infer<typeof quotaOverviewSchema>;

/** Un champ absent ne change rien ; `null` efface la surcharge (agent) ou rend illimité (défauts). */
export const quotaWriteSchema = z
  .object({
    callsPerHour: z.number().int().min(1).max(100000).nullable().optional(),
    toolCallsPerHour: z.number().int().min(1).max(100000).nullable().optional(),
    activeMissions: z.number().int().min(1).max(1000).nullable().optional(),
    dailyBudgetUsd: z.number().positive().max(1_000_000).nullable().optional(),
  })
  .meta({ id: "QuotaWrite" });
export type QuotaWrite = z.infer<typeof quotaWriteSchema>;

export const QUOTA_CODE_LABELS: Record<string, string> = {
  quota_calls_per_hour: "Appels au modèle par heure",
  quota_tool_calls_per_hour: "Appels d'outils par heure",
  quota_daily_budget: "Budget quotidien",
  active_missions: "Missions actives simultanées",
};

// ---------------------------------------------------------------------------
// Validation des sorties (P69)
// ---------------------------------------------------------------------------
export const OUTPUT_RULE_MODES = ["block", "warn", "off"] as const;
export const outputRuleModeSchema = z.enum(OUTPUT_RULE_MODES);
export const OUTPUT_RULE_MODE_LABELS = {
  block: "Bloquer",
  warn: "Avertir",
  off: "Désactivé",
} as const;

export const OUTPUT_RULE_IDS = [
  "secret_leak",
  "pii_leak",
  "unsafe_markup",
  "prompt_injection",
  "placeholder_content",
  "consistency",
  "format",
  "external_links",
  "forbidden_terms",
] as const;
export const outputRuleIdSchema = z.enum(OUTPUT_RULE_IDS);

export const outputRuleSchema = z
  .object({
    rule: outputRuleIdSchema,
    title: z.string(),
    description: z.string(),
    mode: outputRuleModeSchema,
    defaultMode: outputRuleModeSchema,
    params: z.record(z.string(), z.unknown()),
    paramsHelp: z.string().nullable(),
    surfaces: z.array(z.enum(["tool_input", "message", "deliverable"])),
  })
  .meta({ id: "OutputRule" });
export type OutputRuleView = z.infer<typeof outputRuleSchema>;

export const outputRulesSchema = z
  .object({ rules: z.array(outputRuleSchema) })
  .meta({ id: "OutputRules" });
export type OutputRules = z.infer<typeof outputRulesSchema>;

export const outputRuleWriteSchema = z
  .object({
    mode: outputRuleModeSchema,
    params: z.record(z.string(), z.unknown()).optional(),
  })
  .meta({ id: "OutputRuleWrite" });
export type OutputRuleWrite = z.infer<typeof outputRuleWriteSchema>;

export const outputFindingSchema = z.object({
  rule: z.string(),
  severity: z.enum(["block", "warn"]),
  message: z.string(),
});

export const outputValidationSchema = z
  .object({
    id: z.number(),
    createdAt: z.string(),
    agentId: z.uuid().nullable(),
    agentName: z.string().nullable(),
    missionId: z.uuid().nullable(),
    surface: z.enum(["tool_input", "message", "deliverable"]),
    subject: z.string(),
    verdict: z.enum(["warn", "block"]),
    findings: z.array(outputFindingSchema),
    excerpt: z.string().nullable(),
  })
  .meta({ id: "OutputValidation" });
export type OutputValidationEntry = z.infer<typeof outputValidationSchema>;

export const outputValidationListSchema = z
  .object({
    total: z.number(),
    blocked24h: z.number(),
    flagged24h: z.number(),
    items: z.array(outputValidationSchema),
  })
  .meta({ id: "OutputValidationList" });
export type OutputValidationList = z.infer<typeof outputValidationListSchema>;

export const outputValidationQuerySchema = z.object({
  verdict: z.enum(["warn", "block"]).optional(),
  agentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type OutputValidationQuery = z.infer<typeof outputValidationQuerySchema>;

/** Essai d'un texte contre les règles actuelles (rien n'est enregistré). */
export const outputCheckInputSchema = z
  .object({
    surface: z.enum(["tool_input", "message", "deliverable"]).default("message"),
    text: z.string().max(100_000),
  })
  .meta({ id: "OutputCheckWrite" });
export const outputCheckResultSchema = z
  .object({
    verdict: z.enum(["pass", "warn", "block"]),
    findings: z.array(outputFindingSchema),
  })
  .meta({ id: "OutputCheckResult" });
export type OutputCheckResult = z.infer<typeof outputCheckResultSchema>;

// ---------------------------------------------------------------------------
// Secrets chiffrés (P66) — jamais renvoyés : seules les métadonnées sortent de l'API
// ---------------------------------------------------------------------------
export const secretParamsSchema = z.object({
  integration: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(64),
  name: z
    .string()
    .regex(/^[a-z0-9]+(_[a-z0-9]+)*$/)
    .max(64),
});
export const secretWriteSchema = z
  .object({ value: z.string().min(1).max(8192) })
  .meta({ id: "SecretWrite" });
export type SecretWrite = z.infer<typeof secretWriteSchema>;

export const secretMetaSchema = z
  .object({
    integration: z.string(),
    integrationName: z.string(),
    name: z.string(),
    keyVersion: z.number(),
    updatedAt: z.string(),
    rotatedAt: z.string().nullable(),
    /** Chiffré avec une ancienne version de la clé maîtresse : à rechiffrer. */
    outdated: z.boolean(),
  })
  .meta({ id: "SecretMeta" });
export type SecretMeta = z.infer<typeof secretMetaSchema>;

export const secretListSchema = z
  .object({
    /** Faux tant que SECRETS_ENCRYPTION_KEY n'est pas configurée : aucune écriture n'est alors possible. */
    enabled: z.boolean(),
    currentKeyVersion: z.number(),
    integrations: z.array(z.object({ slug: z.string(), name: z.string() })),
    items: z.array(secretMetaSchema),
  })
  .meta({ id: "SecretList" });
export type SecretList = z.infer<typeof secretListSchema>;

export const secretRotationResultSchema = z
  .object({ rotated: z.number(), keyVersion: z.number() })
  .meta({ id: "SecretRotationResult" });
export type SecretRotationResult = z.infer<typeof secretRotationResultSchema>;
