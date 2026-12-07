import { z } from "zod";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Types de traitement et statuts
// ---------------------------------------------------------------------------
export const JOB_KINDS = [
  "orchestrate",
  "periodic_report",
  "indicator_watch",
  "consistency_check",
  "knowledge_index",
  "budget_check",
  "approval_execute",
  "director_report",
  "kpi_snapshot",
  "meeting_round",
  "meeting_minutes",
  "workflow_run",
] as const;
export const jobKindSchema = z.enum(JOB_KINDS);
export type JobKind = z.infer<typeof jobKindSchema>;
export const JOB_KIND_LABELS: Record<JobKind, string> = {
  orchestrate: "Orchestration",
  periodic_report: "Rapport périodique",
  indicator_watch: "Surveillance d'indicateur",
  consistency_check: "Contrôle de cohérence",
  knowledge_index: "Indexation de la mémoire",
  budget_check: "Contrôle du budget IA",
  approval_execute: "Exécution d'une action approuvée",
  director_report: "Rapport périodique d'un directeur",
  kpi_snapshot: "Mesure des indicateurs de performance",
  meeting_round: "Tour de parole d'une réunion",
  meeting_minutes: "Compte-rendu de réunion",
  workflow_run: "Exécution d'un workflow n8n",
};

export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  queued: "En file",
  running: "En cours",
  succeeded: "Terminé",
  failed: "Échec",
  cancelled: "Annulé",
};

export const jobLogLevelSchema = z.enum(["info", "warn", "error"]);

// ---------------------------------------------------------------------------
// Demande d'orchestration : mission, message ou événement
// ---------------------------------------------------------------------------
export const ORCHESTRATION_EVENT_TYPES = [
  "mission.blocked",
  "mission.overdue",
  "deliverable.submitted",
  "indicator.alert",
  "agent.failure",
] as const;
export const orchestrationEventTypeSchema = z.enum(ORCHESTRATION_EVENT_TYPES);
export type OrchestrationEventType = z.infer<typeof orchestrationEventTypeSchema>;

export const orchestrationRequestSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("mission"),
      missionId: z.uuid(),
      /** Consigne complémentaire ; par défaut, l'agent avance la mission selon son rôle. */
      instruction: z.string().trim().min(1).max(4000).optional(),
    }),
    z.object({
      type: z.literal("message"),
      message: z.string().trim().min(1).max(8000),
      /** Directeur visé ; sans lui, le moteur choisit d'après le contenu du message. */
      agentId: z.uuid().optional(),
      missionId: z.uuid().optional(),
      conversationId: z.uuid().optional(),
    }),
    z.object({
      type: z.literal("event"),
      event: orchestrationEventTypeSchema,
      missionId: z.uuid().optional(),
      detail: z.string().trim().min(1).max(2000).optional(),
    }),
  ])
  .meta({ id: "OrchestrationRequest" });
export type OrchestrationRequest = z.infer<typeof orchestrationRequestSchema>;

// ---------------------------------------------------------------------------
// Traitements (jobs)
// ---------------------------------------------------------------------------
export const jobSchema = z
  .object({
    id: z.uuid(),
    kind: jobKindSchema,
    status: jobStatusSchema,
    priority: z.number().int().min(1).max(9),
    title: z.string(),
    attempts: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    runAt: isoDateTime,
    error: z.string().nullable(),
    result: z.record(z.string(), z.unknown()).nullable(),
    payload: z.record(z.string(), z.unknown()),
    lockedBy: z.string().nullable(),
    heartbeatAt: isoDateTime.nullable(),
    startedAt: isoDateTime.nullable(),
    finishedAt: isoDateTime.nullable(),
    agentId: z.uuid().nullable(),
    agentName: z.string().nullable(),
    missionId: z.uuid().nullable(),
    scheduledTaskId: z.uuid().nullable(),
    createdAt: isoDateTime,
  })
  .meta({ id: "Job" });
export type Job = z.infer<typeof jobSchema>;

export const jobLogSchema = z
  .object({
    id: z.number().int(),
    at: isoDateTime,
    level: jobLogLevelSchema,
    step: z.string(),
    message: z.string(),
    data: z.record(z.string(), z.unknown()),
  })
  .meta({ id: "JobLog" });
export type JobLog = z.infer<typeof jobLogSchema>;

export const jobDetailSchema = z
  .object({ job: jobSchema, logs: z.array(jobLogSchema) })
  .meta({ id: "JobDetail" });
export type JobDetail = z.infer<typeof jobDetailSchema>;

export const jobListQuerySchema = z.object({
  status: jobStatusSchema.optional(),
  kind: jobKindSchema.optional(),
  agentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type JobListQuery = z.infer<typeof jobListQuerySchema>;

export const jobCountsSchema = z.object({
  queued: z.number().int().nonnegative(),
  running: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
});
export type JobCounts = z.infer<typeof jobCountsSchema>;

export const jobListSchema = z
  .object({
    items: z.array(jobSchema),
    /** Décompte des 24 dernières heures (en file et en cours : tous). */
    counts: jobCountsSchema,
    /** Vrai si un moteur de traitement a donné signe de vie récemment. */
    engineAlive: z.boolean(),
  })
  .meta({ id: "JobList" });
export type JobList = z.infer<typeof jobListSchema>;

export const jobEnqueueSchema = z
  .object({
    kind: jobKindSchema,
    title: z.string().trim().min(1).max(300),
    priority: z.number().int().min(1).max(9).default(5),
    agentId: z.uuid().optional(),
    missionId: z.uuid().optional(),
    /** Paramètres propres au type : `request` (orchestration), `reportKind`, `indicator`… */
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .meta({ id: "JobEnqueue" });
export type JobEnqueue = z.infer<typeof jobEnqueueSchema>;

// Charges utiles typées, vérifiées par chaque exécuteur.
export const REPORT_PERIODS = ["daily", "weekly", "monthly"] as const;
export const reportPeriodSchema = z.enum(REPORT_PERIODS);
export const periodicReportPayloadSchema = z.object({
  period: reportPeriodSchema.default("weekly"),
});

export const directorReportPayloadSchema = z.object({
  agentId: z.uuid(),
  period: reportPeriodSchema,
  reportType: z
    .enum(["daily", "weekly", "monthly", "financial", "commercial", "marketing", "operational"])
    .optional(),
  scheduleId: z.uuid().optional(),
});
export const kpiSnapshotPayloadSchema = z.object({ force: z.boolean().optional() });
export const meetingRoundPayloadSchema = z.object({
  meetingId: z.uuid(),
  agendaItemId: z.uuid().nullish(),
  replyTo: z.uuid().nullish(),
  mentions: z.array(z.string()).default([]),
  instruction: z.string().nullish(),
});
export const workflowRunPayloadSchema = z.object({ runId: z.uuid() });
export const meetingMinutesPayloadSchema = z.object({ meetingId: z.uuid() });

export const approvalExecutePayloadSchema = z.object({ approvalId: z.uuid() });

export const INDICATORS = [
  "late_missions",
  "blocked_missions",
  "awaiting_validation",
  "failed_jobs_24h",
  "on_time_rate_30d",
] as const;
export const indicatorSchema = z.enum(INDICATORS);
export type Indicator = z.infer<typeof indicatorSchema>;
export const INDICATOR_LABELS: Record<Indicator, string> = {
  late_missions: "Missions en retard",
  blocked_missions: "Missions bloquées",
  awaiting_validation: "Missions à valider",
  failed_jobs_24h: "Traitements en échec (24 h)",
  on_time_rate_30d: "Respect des échéances (30 j, %)",
};
export const indicatorWatchPayloadSchema = z.object({
  indicator: indicatorSchema,
  operator: z.enum(["gt", "lt"]),
  threshold: z.number().finite(),
});
export type IndicatorWatchPayload = z.infer<typeof indicatorWatchPayloadSchema>;

// ---------------------------------------------------------------------------
// Politiques de relance
// ---------------------------------------------------------------------------
export const jobPolicySchema = z
  .object({
    kind: jobKindSchema,
    title: z.string(),
    description: z.string().nullable(),
    isEnabled: z.boolean(),
    retryEnabled: z.boolean(),
    maxAttempts: z.number().int().min(1).max(20),
    backoffSeconds: z.number().int().min(1).max(86_400),
    backoffFactor: z.number().min(1).max(10),
    maxBackoffSeconds: z.number().int().min(1).max(604_800),
    timeoutSeconds: z.number().int().min(5).max(7200),
    heartbeatTimeoutSeconds: z.number().int().min(10).max(3600),
    notifyOnFailure: z.boolean(),
  })
  .meta({ id: "JobPolicy" });
export type JobPolicy = z.infer<typeof jobPolicySchema>;

export const jobPolicyUpdateSchema = jobPolicySchema
  .omit({ kind: true, title: true, description: true })
  .partial()
  .meta({ id: "JobPolicyUpdate" });
export type JobPolicyUpdate = z.infer<typeof jobPolicyUpdateSchema>;

export const jobPolicyListSchema = z
  .object({ items: z.array(jobPolicySchema) })
  .meta({ id: "JobPolicyList" });

// ---------------------------------------------------------------------------
// Planificateur
// ---------------------------------------------------------------------------
export const TASK_FREQUENCIES = ["interval", "daily", "weekly", "monthly"] as const;
export const taskFrequencySchema = z.enum(TASK_FREQUENCIES);
export type TaskFrequency = z.infer<typeof taskFrequencySchema>;
export const TASK_FREQUENCY_LABELS: Record<TaskFrequency, string> = {
  interval: "Toutes les N minutes",
  daily: "Chaque jour",
  weekly: "Chaque semaine",
  monthly: "Chaque mois",
};

const runTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM.");

export const scheduledTaskInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    kind: jobKindSchema,
    payload: z.record(z.string(), z.unknown()).default({}),
    frequency: taskFrequencySchema,
    intervalMinutes: z.number().int().min(5).max(10_080).optional(),
    weekday: z.number().int().min(1).max(7).optional(),
    monthDay: z.number().int().min(1).max(31).optional(),
    runTime: runTime.default("08:00"),
    timezone: z.string().trim().min(1).max(64).default("Europe/Paris"),
  })
  .superRefine((value, ctx) => {
    if (value.frequency === "interval" && value.intervalMinutes === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["intervalMinutes"],
        message: "Indiquez l'intervalle.",
      });
    }
    if (value.frequency === "weekly" && value.weekday === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["weekday"],
        message: "Choisissez le jour de la semaine.",
      });
    }
    if (value.frequency === "monthly" && value.monthDay === undefined) {
      ctx.addIssue({ code: "custom", path: ["monthDay"], message: "Choisissez le jour du mois." });
    }
  })
  .meta({ id: "ScheduledTaskWrite" });
export type ScheduledTaskInput = z.infer<typeof scheduledTaskInputSchema>;

export const scheduledTaskSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: jobKindSchema,
    payload: z.record(z.string(), z.unknown()),
    frequency: taskFrequencySchema,
    intervalMinutes: z.number().int().nullable(),
    weekday: z.number().int().nullable(),
    monthDay: z.number().int().nullable(),
    runTime: z.string(),
    timezone: z.string(),
    isEnabled: z.boolean(),
    nextRunAt: isoDateTime.nullable(),
    lastRunAt: isoDateTime.nullable(),
    lastStatus: z.enum(["queued", "succeeded", "failed"]).nullable(),
    lastJobId: z.uuid().nullable(),
    consecutiveFailures: z.number().int().nonnegative(),
    createdAt: isoDateTime,
  })
  .meta({ id: "ScheduledTask" });
export type ScheduledTask = z.infer<typeof scheduledTaskSchema>;

export const scheduledTaskListSchema = z
  .object({ items: z.array(scheduledTaskSchema) })
  .meta({ id: "ScheduledTaskList" });

export const schedulerTickSchema = z
  .object({
    enqueued: z.number().int().nonnegative(),
    reaped: z.number().int().nonnegative(),
    missionOccurrences: z.number().int().nonnegative(),
  })
  .meta({ id: "SchedulerTick" });
export type SchedulerTick = z.infer<typeof schedulerTickSchema>;

export function describeScheduledTask(
  task: Pick<ScheduledTask, "frequency" | "intervalMinutes" | "weekday" | "monthDay" | "runTime">,
): string {
  const time = task.runTime.slice(0, 5);
  switch (task.frequency) {
    case "interval":
      return `Toutes les ${task.intervalMinutes ?? "?"} minutes`;
    case "daily":
      return `Chaque jour à ${time}`;
    case "weekly": {
      const days = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
      return `Chaque ${days[(task.weekday ?? 1) - 1] ?? "?"} à ${time}`;
    }
    case "monthly":
      return `Le ${task.monthDay === 1 ? "1er" : (task.monthDay ?? "?")} de chaque mois à ${time}`;
  }
}

// ---------------------------------------------------------------------------
// Surveillance des agents
// ---------------------------------------------------------------------------
export const AGENT_HEALTH = ["idle", "working", "stalled", "failing"] as const;
export const agentHealthSchema = z.enum(AGENT_HEALTH);
export type AgentHealth = z.infer<typeof agentHealthSchema>;
export const AGENT_HEALTH_LABELS: Record<AgentHealth, string> = {
  idle: "Disponible",
  working: "Au travail",
  stalled: "Ne répond plus",
  failing: "En échec",
};

export const agentRuntimeSchema = z
  .object({
    agentId: z.uuid(),
    name: z.string(),
    title: z.string(),
    health: agentHealthSchema,
    running: z.number().int().nonnegative(),
    queued: z.number().int().nonnegative(),
    succeeded24h: z.number().int().nonnegative(),
    failed24h: z.number().int().nonnegative(),
    lastHeartbeatAt: isoDateTime.nullable(),
    lastFinishedAt: isoDateTime.nullable(),
    lastError: z.string().nullable(),
  })
  .meta({ id: "AgentRuntime" });
export type AgentRuntime = z.infer<typeof agentRuntimeSchema>;

export const agentRuntimeListSchema = z
  .object({ items: z.array(agentRuntimeSchema), engineAlive: z.boolean() })
  .meta({ id: "AgentRuntimeList" });

export const consistencyFindingSchema = z.object({
  code: z.string(),
  severity: z.enum(["info", "warning", "critical"]),
  entity: z.string(),
  entityId: z.uuid(),
  message: z.string(),
});
export type ConsistencyFinding = z.infer<typeof consistencyFindingSchema>;
export const consistencyReportSchema = z
  .object({
    checkedAt: isoDateTime,
    count: z.number().int().nonnegative(),
    findings: z.array(consistencyFindingSchema),
  })
  .meta({ id: "ConsistencyReport" });
export type ConsistencyReport = z.infer<typeof consistencyReportSchema>;

// ---------------------------------------------------------------------------
// Périmètre d'outils par agent
// ---------------------------------------------------------------------------
export const toolConstraintsSchema = z
  .object({
    /** database.query : jeux de données consultables. */
    datasets: z.array(z.string().min(1).max(60)).max(30).optional(),
    /** http.fetch : domaines appelables (obligatoire pour que l'outil fonctionne). */
    allowedHosts: z.array(z.string().min(3).max(200)).max(20).optional(),
    /** create_task : priorité maximale des missions créées. */
    maxPriority: z.enum(["low", "normal", "high", "critical"]).optional(),
    /** Nombre maximal d'appels de cet outil par exécution. */
    maxCallsPerRun: z.number().int().min(1).max(50).optional(),
    /** run_workflow : identifiants des workflows n8n autorisés (obligatoire). */
    workflows: z.array(z.string().min(1).max(60)).max(50).optional(),
    /** mcp_read / mcp_act : identifiants des serveurs MCP autorisés (obligatoire). */
    mcpServers: z.array(z.string().min(1).max(60)).max(20).optional(),
    /** zoho_* : modules Zoho accessibles (sinon, ceux de la liste blanche du connecteur). */
    zohoModules: z.array(z.string().min(1).max(40)).max(20).optional(),
  })
  .strict()
  .meta({ id: "ToolConstraints" });
export type ToolConstraints = z.infer<typeof toolConstraintsSchema>;

export const toolMatrixCellSchema = z.object({
  granted: z.boolean(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(),
  expiresAt: isoDateTime.nullable(),
  constraints: z.record(z.string(), z.unknown()),
});
export const toolMatrixSchema = z
  .object({
    tools: z.array(
      z.object({
        capability: z.string(),
        name: z.string(),
        title: z.string(),
        description: z.string(),
        effect: z.enum(["read", "write"]),
      }),
    ),
    agents: z.array(
      z.object({
        agentId: z.uuid(),
        name: z.string(),
        title: z.string(),
        departmentName: z.string().nullable(),
        autonomyLevel: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        cells: z.record(z.string(), toolMatrixCellSchema),
      }),
    ),
  })
  .meta({ id: "ToolMatrix" });
export type ToolMatrix = z.infer<typeof toolMatrixSchema>;
