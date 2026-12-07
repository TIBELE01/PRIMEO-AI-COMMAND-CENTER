import { z } from "zod";
import { reportPeriodSchema } from "./operations";

// ---------------------------------------------------------------------------
// Pilotage exécutif : alertes (P75), rapports (P71–P72), performance (P73), réunions (P74),
// tableau de bord (P70). Les schémas décrivent ce que renvoient les fonctions SQL ; les objets
// profonds peu structurés restent « souples » (loose) pour ne rien perdre à la sérialisation.
// ---------------------------------------------------------------------------
const id = z.uuid();
const ts = z.string();
const nullableTs = z.string().nullable();

// ------------------------------------------------------------------ Alertes
export const ALERT_SEVERITIES = ["info", "warning", "critical"] as const;
export const alertSeveritySchema = z.enum(ALERT_SEVERITIES);
export type AlertSeverity = z.infer<typeof alertSeveritySchema>;
export const ALERT_SEVERITY_LABELS: Record<AlertSeverity, string> = {
  info: "Information",
  warning: "À surveiller",
  critical: "Critique",
};

export const ALERT_CATEGORIES = ["anomaly", "event", "drift", "risk"] as const;
export const alertCategorySchema = z.enum(ALERT_CATEGORIES);
export type AlertCategory = z.infer<typeof alertCategorySchema>;
export const ALERT_CATEGORY_LABELS: Record<AlertCategory, string> = {
  anomaly: "Anomalie",
  event: "Événement important",
  drift: "Dérive",
  risk: "Risque",
};

export const ALERT_STATUSES = [
  "open",
  "qualified",
  "in_progress",
  "escalated",
  "resolved",
  "dismissed",
] as const;
export const alertStatusSchema = z.enum(ALERT_STATUSES);
export type AlertStatus = z.infer<typeof alertStatusSchema>;
export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = {
  open: "À qualifier",
  qualified: "Qualifiée",
  in_progress: "En traitement",
  escalated: "Escaladée",
  resolved: "Traitée",
  dismissed: "Écartée",
};

export const ALERT_QUALIFICATIONS = ["confirmed", "false_positive", "to_watch"] as const;
export const alertQualificationSchema = z.enum(ALERT_QUALIFICATIONS);
export type AlertQualification = z.infer<typeof alertQualificationSchema>;
export const ALERT_QUALIFICATION_LABELS: Record<AlertQualification, string> = {
  confirmed: "Confirmée",
  false_positive: "Fausse alerte",
  to_watch: "À surveiller",
};

export const ALERT_SOURCES = [
  "agent",
  "system",
  "indicator",
  "safeguard",
  "job",
  "output",
] as const;
export const alertSourceSchema = z.enum(ALERT_SOURCES);
export const ALERT_SOURCE_LABELS: Record<(typeof ALERT_SOURCES)[number], string> = {
  agent: "Un agent",
  system: "La plateforme",
  indicator: "Un indicateur",
  safeguard: "Un garde-fou",
  job: "Un traitement",
  output: "Un contrôle de sortie",
};

export const alertSchema = z
  .object({
    id,
    reference: z.string(),
    severity: alertSeveritySchema,
    category: alertCategorySchema,
    title: z.string(),
    description: z.string().nullable(),
    sourceType: alertSourceSchema,
    agentId: id.nullable(),
    agentName: z.string().nullable(),
    missionId: id.nullable(),
    missionReference: z.string().nullable(),
    status: alertStatusSchema,
    qualification: alertQualificationSchema.nullable(),
    assignedAgentId: id.nullable(),
    assignedAgentName: z.string().nullable(),
    escalationMissionId: id.nullable(),
    escalationMissionReference: z.string().nullable(),
    escalatedAt: nullableTs,
    linkPath: z.string().nullable(),
    occurrences: z.number(),
    firstSeenAt: ts,
    lastSeenAt: ts,
    resolvedAt: nullableTs,
    resolutionNote: z.string().nullable(),
    details: z.record(z.string(), z.unknown()).nullable(),
  })
  .meta({ id: "Alert" });
export type Alert = z.infer<typeof alertSchema>;

export const alertEventSchema = z
  .object({
    id: z.union([z.number(), z.string()]),
    occurredAt: ts,
    type: z.string(),
    actorType: z.string(),
    actorName: z.string().nullable(),
    fromStatus: z.string().nullable(),
    toStatus: z.string().nullable(),
    note: z.string().nullable(),
  })
  .meta({ id: "AlertEvent" });

export const alertDetailSchema = alertSchema
  .extend({ events: z.array(alertEventSchema) })
  .meta({ id: "AlertDetail" });
export type AlertDetail = z.infer<typeof alertDetailSchema>;

export const alertListSchema = z
  .object({
    total: z.number(),
    counts: z.object({
      active: z.number(),
      critical: z.number(),
      warning: z.number(),
      info: z.number(),
      escalated: z.number(),
      unqualified: z.number(),
      closed24h: z.number(),
    }),
    items: z.array(alertSchema),
  })
  .meta({ id: "AlertList" });
export type AlertList = z.infer<typeof alertListSchema>;

export const alertQuerySchema = z.object({
  scope: z.enum(["active", "closed", "all"]).default("active"),
  severity: alertSeveritySchema.optional(),
  category: alertCategorySchema.optional(),
  status: alertStatusSchema.optional(),
  sourceType: alertSourceSchema.optional(),
  agentId: id.optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AlertQuery = z.infer<typeof alertQuerySchema>;

export const alertQualifyWriteSchema = z
  .object({
    qualification: alertQualificationSchema,
    note: z.string().trim().max(1000).optional(),
  })
  .meta({ id: "AlertQualifyWrite" });
export const alertStatusWriteSchema = z
  .object({
    status: z.enum(["in_progress", "resolved", "dismissed", "open"]),
    note: z.string().trim().max(1000).optional(),
    assigneeAgentId: id.optional(),
  })
  .meta({ id: "AlertStatusWrite" });
export const alertCommentWriteSchema = z
  .object({ note: z.string().trim().min(2).max(1000) })
  .meta({ id: "AlertCommentWrite" });
export const alertEscalateWriteSchema = z
  .object({
    note: z.string().trim().min(3).max(1000),
    targetAgentId: id.optional(),
    createMission: z.boolean().default(false),
  })
  .meta({ id: "AlertEscalateWrite" });
export type AlertEscalateWrite = z.infer<typeof alertEscalateWriteSchema>;

/** Alerte remontée par un agent (outil `raise_alert`). */
export const raiseAlertInputSchema = z.object({
  severity: alertSeveritySchema,
  category: alertCategorySchema,
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(2000),
  missionId: id.optional(),
  dedupeKey: z.string().trim().min(3).max(120).optional(),
});

// ------------------------------------------------------------------ Rapports
export const REPORT_TYPES = [
  "daily",
  "weekly",
  "monthly",
  "financial",
  "commercial",
  "marketing",
  "operational",
  "ad_hoc",
] as const;
export const reportTypeSchema = z.enum(REPORT_TYPES);
export type ReportType = z.infer<typeof reportTypeSchema>;
export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  daily: "Quotidien",
  weekly: "Hebdomadaire",
  monthly: "Mensuel",
  financial: "Financier",
  commercial: "Commercial",
  marketing: "Marketing",
  operational: "Opérationnel",
  ad_hoc: "Ponctuel",
};
export const REPORT_SOURCES = ["agent", "auto", "system", "meeting"] as const;
export const reportSourceSchema = z.enum(REPORT_SOURCES);
export const REPORT_SOURCE_LABELS: Record<(typeof REPORT_SOURCES)[number], string> = {
  agent: "Rédigé par un agent",
  auto: "Rapport automatique",
  system: "Plateforme",
  meeting: "Compte-rendu de réunion",
};

export const reportSchema = z
  .object({
    id,
    type: reportTypeSchema,
    status: z.enum(["draft", "published", "archived"]),
    title: z.string(),
    summary: z.string().nullable(),
    source: reportSourceSchema,
    periodStart: nullableTs,
    periodEnd: nullableTs,
    publishedAt: nullableTs,
    readAt: nullableTs,
    createdAt: ts,
    department: z.object({ id, name: z.string() }).nullable(),
    author: z.object({ id, name: z.string(), title: z.string().nullable() }).nullable(),
    mission: z.object({ id, reference: z.string(), title: z.string() }).nullable(),
    scheduleId: id.nullable(),
    jobId: id.nullable(),
  })
  .meta({ id: "Report" });
export type Report = z.infer<typeof reportSchema>;

export const reportDetailSchema = reportSchema
  .extend({ content: z.string() })
  .meta({ id: "ReportDetail" });
export type ReportDetail = z.infer<typeof reportDetailSchema>;

export const reportListSchema = z
  .object({
    total: z.number(),
    unread: z.number(),
    byType: z.record(z.string(), z.number()),
    items: z.array(reportSchema),
  })
  .meta({ id: "ReportList" });
export type ReportList = z.infer<typeof reportListSchema>;

const csvList = z
  .union([z.string(), z.array(z.string())])
  .transform((value) => (Array.isArray(value) ? value : value.split(",").filter(Boolean)));
export const reportQuerySchema = z.object({
  types: csvList.pipe(z.array(reportTypeSchema)).optional(),
  status: z.enum(["published", "archived", "all"]).default("published"),
  departmentId: id.optional(),
  authorAgentId: id.optional(),
  missionId: id.optional(),
  source: reportSourceSchema.optional(),
  unread: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export const reportExportQuerySchema = reportQuerySchema
  .omit({ limit: true, offset: true })
  .extend({ format: z.enum(["md", "json", "csv"]).default("md") });

export const reportReadWriteSchema = z
  .object({ read: z.boolean() })
  .meta({ id: "ReportReadWrite" });
export const reportStatusWriteSchema = z
  .object({ status: z.enum(["published", "archived"]) })
  .meta({ id: "ReportStatusWrite" });

// Génération automatique (P72)
export type ReportPeriod = z.infer<typeof reportPeriodSchema>;

export const reportScheduleSchema = z
  .object({
    id,
    agentId: id,
    period: reportPeriodSchema,
    reportType: reportTypeSchema.nullable(),
    frequency: z.string(),
    weekday: z.number().nullable(),
    monthDay: z.number().nullable(),
    runTime: z.string(),
    timezone: z.string(),
    isEnabled: z.boolean(),
    nextRunAt: nullableTs,
    lastRunAt: nullableTs,
    lastStatus: z.string().nullable(),
    lastJobId: id.nullable(),
    lastJobStatus: z.string().nullable(),
    lastJobError: z.string().nullable(),
    consecutiveFailures: z.number(),
  })
  .meta({ id: "ReportSchedule" });
export type ReportSchedule = z.infer<typeof reportScheduleSchema>;

export const reportScheduleDirectorSchema = z
  .object({
    agentId: id,
    name: z.string(),
    title: z.string().nullable(),
    department: z.string(),
    status: z.string(),
    hasReportInstructions: z.boolean(),
    lastReport: z
      .object({ id, title: z.string(), publishedAt: nullableTs, type: z.string() })
      .nullable(),
    schedules: z.array(reportScheduleSchema),
  })
  .meta({ id: "ReportScheduleDirector" });
export const reportSchedulesSchema = z
  .object({ items: z.array(reportScheduleDirectorSchema) })
  .meta({ id: "ReportSchedules" });
export type ReportSchedules = z.infer<typeof reportSchedulesSchema>;

export const reportScheduleWriteSchema = z
  .object({
    agentId: id,
    period: reportPeriodSchema,
    reportType: reportTypeSchema.optional(),
    weekday: z.number().int().min(1).max(7).optional(),
    monthDay: z.number().int().min(1).max(28).optional(),
    runTime: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .default("08:00"),
    timezone: z.string().min(3).max(64).default("Europe/Paris"),
  })
  .meta({ id: "ReportScheduleWrite" });
export type ReportScheduleWrite = z.infer<typeof reportScheduleWriteSchema>;
export const reportScheduleEnabledWriteSchema = z
  .object({ enabled: z.boolean() })
  .meta({ id: "ReportScheduleEnabledWrite" });

// ------------------------------------------------------------------ Performance
export const KPI_DIRECTIONS = ["higher_is_better", "lower_is_better", "target_is_best"] as const;
export const kpiDirectionSchema = z.enum(KPI_DIRECTIONS);
export const KPI_DIRECTION_LABELS: Record<(typeof KPI_DIRECTIONS)[number], string> = {
  higher_is_better: "Plus haut = mieux",
  lower_is_better: "Plus bas = mieux",
  target_is_best: "Proche de la cible",
};
export const KPI_METRICS = [
  "missions_completed",
  "on_time_rate",
  "late_missions",
  "active_missions",
  "avg_cycle_days",
  "tool_success_rate",
  "deliverable_approval_rate",
  "cost_usd",
  "ai_calls",
  "alerts_open",
] as const;
export const kpiMetricSchema = z.enum(KPI_METRICS);
export type KpiMetric = z.infer<typeof kpiMetricSchema>;
export const KPI_METRIC_LABELS: Record<KpiMetric, string> = {
  missions_completed: "Missions terminées",
  on_time_rate: "Taux de livraison à l'heure",
  late_missions: "Missions en retard",
  active_missions: "Missions en cours",
  avg_cycle_days: "Durée moyenne d'une mission (jours)",
  tool_success_rate: "Taux de réussite des outils",
  deliverable_approval_rate: "Taux de livrables validés",
  cost_usd: "Coût d'IA ($)",
  ai_calls: "Appels aux modèles",
  alerts_open: "Alertes ouvertes",
};
export const KPI_STATUSES = ["on_track", "at_risk", "off_track", "no_data"] as const;
export const kpiStatusSchema = z.enum(KPI_STATUSES);
export type KpiStatus = z.infer<typeof kpiStatusSchema>;
export const KPI_STATUS_LABELS: Record<KpiStatus, string> = {
  on_track: "Dans la cible",
  at_risk: "À risque",
  off_track: "Hors cible",
  no_data: "Pas de mesure",
};

export const kpiSchema = z
  .object({
    id,
    name: z.string(),
    description: z.string().nullable(),
    unit: z.string(),
    direction: kpiDirectionSchema,
    targetValue: z.number().nullable(),
    metric: z.string().nullable(),
    windowDays: z.number().nullable(),
    objectiveId: id.nullable(),
    archivedAt: nullableTs,
    latest: z.object({ value: z.number(), at: ts, source: z.string() }).nullable(),
    previous: z.object({ value: z.number(), at: ts }).nullable(),
    state: z.object({ status: kpiStatusSchema, progress: z.number().nullable() }),
    series: z.array(z.object({ at: ts, value: z.number() })),
  })
  .meta({ id: "Kpi" });
export type Kpi = z.infer<typeof kpiSchema>;

export const performanceObjectiveSchema = z
  .object({
    id,
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(["draft", "active", "achieved", "missed", "cancelled"]),
    periodStart: nullableTs,
    periodEnd: nullableTs,
    archivedAt: nullableTs,
    kpis: z.array(kpiSchema),
  })
  .meta({ id: "PerformanceObjective" });
export type PerformanceObjective = z.infer<typeof performanceObjectiveSchema>;

export const performanceScopeSchema = z
  .object({
    kind: z.enum(["agent", "department", "company"]),
    id: id.nullable(),
    name: z.string(),
    title: z.string().nullable(),
    department: z.string().nullable(),
    objectives: z.array(performanceObjectiveSchema),
    looseKpis: z.array(kpiSchema),
    summary: z.object({
      onTrack: z.number(),
      atRisk: z.number(),
      offTrack: z.number(),
      noData: z.number(),
      score: z.number().nullable(),
    }),
  })
  .meta({ id: "PerformanceScope" });
export type PerformanceScope = z.infer<typeof performanceScopeSchema>;

export const performanceOverviewSchema = z
  .object({ scopes: z.array(performanceScopeSchema), generatedAt: ts })
  .meta({ id: "PerformanceOverview" });
export type PerformanceOverview = z.infer<typeof performanceOverviewSchema>;

export const performanceCompareSchema = z
  .object({
    days: z.number(),
    metrics: z.array(z.string()),
    rows: z.array(
      z.object({
        agentId: id,
        name: z.string(),
        title: z.string().nullable(),
        department: z.string(),
        values: z.record(z.string(), z.number().nullable()),
      }),
    ),
  })
  .meta({ id: "PerformanceCompare" });
export type PerformanceCompare = z.infer<typeof performanceCompareSchema>;

export const kpiSeriesSchema = z
  .object({
    kpiId: id,
    name: z.string(),
    unit: z.string(),
    targetValue: z.number().nullable(),
    direction: kpiDirectionSchema,
    points: z.array(z.object({ at: ts, value: z.number(), source: z.string() })),
  })
  .meta({ id: "KpiSeries" });
export type KpiSeries = z.infer<typeof kpiSeriesSchema>;

const owner = {
  agentId: id.optional(),
  departmentId: id.optional(),
};
export const performanceObjectiveWriteSchema = z
  .object({
    ...owner,
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(1000).optional(),
    status: z.enum(["draft", "active", "achieved", "missed", "cancelled"]).default("active"),
    periodStart: z.iso.date(),
    periodEnd: z.iso.date(),
  })
  .meta({ id: "PerformanceObjectiveWrite" });
export type PerformanceObjectiveWrite = z.infer<typeof performanceObjectiveWriteSchema>;
export const kpiWriteSchema = z
  .object({
    ...owner,
    objectiveId: id.optional(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).optional(),
    unit: z.string().trim().min(1).max(24),
    direction: kpiDirectionSchema.default("higher_is_better"),
    targetValue: z.number(),
    metric: kpiMetricSchema.optional(),
    windowDays: z.number().int().min(1).max(365).default(30),
  })
  .meta({ id: "KpiWrite" });
export type KpiWrite = z.infer<typeof kpiWriteSchema>;
export const kpiRecordWriteSchema = z
  .object({
    value: z.number(),
    measuredAt: z.iso.datetime({ offset: true }).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .meta({ id: "KpiRecordWrite" });
export const archiveWriteSchema = z.object({ archived: z.boolean() }).meta({ id: "ArchiveWrite" });
export const performanceQuerySchema = z.object({
  includeArchived: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .default(false),
});
export const performanceDaysQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(730).default(30),
});

// ------------------------------------------------------------------ Réunions
export const MEETING_STATUSES = [
  "planned",
  "in_progress",
  "closing",
  "completed",
  "cancelled",
] as const;
export const meetingStatusSchema = z.enum(MEETING_STATUSES);
export type MeetingStatus = z.infer<typeof meetingStatusSchema>;
export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  planned: "Planifiée",
  in_progress: "En cours",
  closing: "Compte-rendu en cours",
  completed: "Terminée",
  cancelled: "Annulée",
};
export const AGENDA_STATUS_LABELS = {
  pending: "À traiter",
  discussing: "En discussion",
  discussed: "Traité",
  skipped: "Écarté",
} as const;
export const MEETING_ACTION_STATUS_LABELS = {
  open: "À faire",
  done: "Fait",
  cancelled: "Annulée",
  converted: "Mission créée",
} as const;

const priority = z.enum(["low", "normal", "high", "critical"]);

export const meetingParticipantSchema = z.object({
  agentId: id,
  slug: z.string(),
  name: z.string(),
  title: z.string().nullable(),
  department: z.string(),
});
export const meetingAgendaItemSchema = z.object({
  id,
  position: z.number(),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(["pending", "discussing", "discussed", "skipped"]),
  outcome: z.string().nullable(),
});
export const meetingActionSchema = z
  .object({
    id,
    title: z.string(),
    description: z.string().nullable(),
    ownerAgentId: id.nullable(),
    ownerName: z.string().nullable(),
    dueOn: nullableTs,
    priority,
    status: z.enum(["open", "done", "cancelled", "converted"]),
    missionId: id.nullable(),
    missionReference: z.string().nullable(),
    source: z.enum(["minutes", "manual"]),
  })
  .meta({ id: "MeetingAction" });
export type MeetingAction = z.infer<typeof meetingActionSchema>;

export const meetingSchema = z
  .object({
    id,
    reference: z.string(),
    title: z.string(),
    objective: z.string().nullable(),
    status: meetingStatusSchema,
    conversationId: id,
    scheduledAt: nullableTs,
    startedAt: nullableTs,
    endedAt: nullableTs,
    busy: z.boolean(),
    busyJobId: id.nullable(),
    lastError: z.string().nullable(),
    summary: z.string().nullable(),
    minutes: z.string().nullable(),
    decisions: z.array(z.string()),
    reportId: id.nullable(),
    roundsCount: z.number(),
    cancelReason: z.string().nullable(),
    createdAt: ts,
    participants: z.array(meetingParticipantSchema),
    agenda: z.array(meetingAgendaItemSchema),
    actions: z.array(meetingActionSchema),
  })
  .meta({ id: "Meeting" });
export type Meeting = z.infer<typeof meetingSchema>;

export const meetingListItemSchema = z.object({
  id,
  reference: z.string(),
  title: z.string(),
  status: meetingStatusSchema,
  scheduledAt: nullableTs,
  startedAt: nullableTs,
  endedAt: nullableTs,
  participants: z.number(),
  agendaItems: z.number(),
  openActions: z.number(),
  busy: z.boolean(),
  summary: z.string().nullable(),
});
export const meetingListSchema = z
  .object({
    total: z.number(),
    counts: z.object({
      planned: z.number(),
      inProgress: z.number(),
      completed: z.number(),
      openActions: z.number(),
    }),
    items: z.array(meetingListItemSchema),
  })
  .meta({ id: "MeetingList" });
export type MeetingList = z.infer<typeof meetingListSchema>;

export const meetingQuerySchema = z.object({
  status: meetingStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

const agendaWrite = z.array(
  z.object({
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(2000).optional(),
  }),
);
export const meetingCreateSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    objective: z.string().trim().max(2000).optional(),
    scheduledAt: z.iso.datetime({ offset: true }).optional(),
    agentIds: z.array(id).min(2).max(12),
    agenda: agendaWrite.min(1).max(20),
  })
  .meta({ id: "MeetingCreateWrite" });
export type MeetingCreate = z.infer<typeof meetingCreateSchema>;
export const meetingUpdateSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    objective: z.string().trim().max(2000).optional(),
    scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
    agentIds: z.array(id).min(2).max(12).optional(),
    agenda: agendaWrite.min(1).max(20).optional(),
  })
  .meta({ id: "MeetingUpdateWrite" });
export const meetingCancelSchema = z
  .object({ reason: z.string().trim().min(3).max(1000) })
  .meta({ id: "MeetingCancelWrite" });
export const meetingRoundSchema = z
  .object({
    agendaItemId: id.optional(),
    instruction: z.string().trim().min(2).max(2000).optional(),
    /** Slugs des directeurs sollicités ; vide = tous, à tour de rôle. */
    mentions: z.array(z.string().max(80)).max(12).optional(),
  })
  .refine((v) => v.agendaItemId !== undefined || v.instruction !== undefined, {
    message: "Donnez une consigne ou choisissez un point de l'ordre du jour.",
  })
  .meta({ id: "MeetingRoundWrite" });
export type MeetingRound = z.infer<typeof meetingRoundSchema>;
export const meetingItemStatusSchema = z
  .object({
    status: z.enum(["pending", "discussed", "skipped"]),
    outcome: z.string().trim().max(2000).optional(),
  })
  .meta({ id: "MeetingItemStatusWrite" });
export const meetingActionWriteSchema = z
  .object({
    title: z.string().trim().min(3).max(300),
    description: z.string().trim().max(2000).optional(),
    ownerAgentId: id.optional(),
    dueOn: z.iso.date().optional(),
    priority: priority.default("normal"),
  })
  .meta({ id: "MeetingActionWrite" });
export const meetingActionStatusSchema = z
  .object({ status: z.enum(["open", "done", "cancelled"]) })
  .meta({ id: "MeetingActionStatusWrite" });
export const meetingJobSchema = z.object({ jobId: id }).meta({ id: "MeetingJob" });

export const meetingTranscriptSchema = z
  .object({
    messages: z.array(
      z.object({
        at: ts,
        sender: z.string(),
        agentId: id.nullable(),
        content: z.string(),
      }),
    ),
  })
  .meta({ id: "MeetingTranscript" });
export type MeetingTranscript = z.infer<typeof meetingTranscriptSchema>;

/** Compte-rendu structuré attendu du modèle (validé avant d'être enregistré). */
export const meetingMinutesDraftSchema = z.object({
  summary: z.string().trim().min(10).max(4000),
  minutes: z.string().trim().min(20).max(50_000),
  decisions: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  actions: z
    .array(
      z.object({
        title: z.string().trim().min(3).max(300),
        description: z.string().trim().max(2000).optional(),
        ownerAgentId: z.string().optional(),
        dueOn: z.string().optional(),
        priority: priority.optional(),
      }),
    )
    .max(30)
    .default([]),
  itemOutcomes: z
    .array(z.object({ itemId: z.string(), outcome: z.string().trim().max(2000) }))
    .max(20)
    .default([]),
});
export type MeetingMinutesDraft = z.infer<typeof meetingMinutesDraftSchema>;

// ------------------------------------------------------------------ Tableau de bord
export const DASHBOARD_WIDGETS = [
  "directions",
  "missions",
  "approvals",
  "alerts",
  "reports",
  "kpis",
  "safeguards",
  "budget",
  "meetings",
] as const;
export const dashboardWidgetIdSchema = z.enum(DASHBOARD_WIDGETS);
export type DashboardWidgetId = z.infer<typeof dashboardWidgetIdSchema>;
export const DASHBOARD_WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  directions: "Activité des directions",
  missions: "Missions",
  approvals: "Demandes de validation",
  alerts: "Alertes",
  reports: "Rapports récents",
  kpis: "Indicateurs clés",
  safeguards: "Sécurité",
  budget: "Budget d'IA",
  meetings: "Réunions de direction",
};

export const dashboardLayoutSchema = z
  .object({
    widgets: z
      .array(
        z.object({
          id: dashboardWidgetIdSchema,
          visible: z.boolean(),
          size: z.enum(["half", "full"]).default("half"),
        }),
      )
      .max(20),
  })
  .meta({ id: "DashboardLayout" });
export type DashboardLayout = z.infer<typeof dashboardLayoutSchema>;
export const dashboardLayoutResponseSchema = z
  .object({ layout: dashboardLayoutSchema.nullable() })
  .meta({ id: "DashboardLayoutResponse" });

const direction = z.object({
  id,
  name: z.string(),
  slug: z.string(),
  agents: z.number(),
  activeAgents: z.number(),
  activeMissions: z.number(),
  completed30d: z.number(),
  blockedMissions: z.number(),
  lastActivityAt: nullableTs,
  openAlerts: z.number().nullable().optional(),
  kpisOffTrack: z.number().nullable().optional(),
});
const missionItem = z.object({
  id,
  reference: z.string(),
  title: z.string(),
  status: z.string(),
  priority: z.string(),
  progress: z.number(),
  dueAt: nullableTs,
  overdue: z.boolean(),
  lead: z.string().nullable(),
});
const approvalItem = z.object({
  id,
  reference: z.string(),
  title: z.string(),
  urgency: z.string().nullable(),
  createdAt: ts,
  agent: z.string().nullable(),
  expiresAt: nullableTs,
});
const meetingItem = z.object({
  id,
  reference: z.string(),
  title: z.string(),
  status: meetingStatusSchema,
  scheduledAt: nullableTs,
  participants: z.number(),
});

export const executiveOverviewSchema = z
  .object({
    generatedAt: ts,
    directions: z.array(direction).optional(),
    missions: z
      .object({
        counts: z.record(z.string(), z.number()),
        overdue: z.number(),
        completed7d: z.number(),
        inProgress: z.array(missionItem),
      })
      .optional(),
    approvals: z
      .object({ pending: z.number(), urgent: z.number(), items: z.array(approvalItem) })
      .optional(),
    alerts: z
      .object({
        active: z.number(),
        critical: z.number(),
        warning: z.number(),
        unqualified: z.number(),
        escalated: z.number(),
        items: z.array(alertSchema),
      })
      .optional(),
    reports: z.object({ unread: z.number(), items: z.array(reportSchema) }).optional(),
    kpis: z
      .object({
        counts: z.object({
          onTrack: z.number(),
          atRisk: z.number(),
          offTrack: z.number(),
          noData: z.number(),
        }),
        items: z.array(kpiSchema.extend({ owner: z.string() })),
      })
      .optional(),
    safeguards: z
      .object({
        systemHalted: z.boolean(),
        activeKillSwitches: z.number(),
        securityEvents24h: z.number(),
      })
      .optional(),
    budget: z
      .object({
        monthStart: ts,
        budgetUsd: z.number(),
        spentUsd: z.number(),
        percent: z.number().nullable(),
        alertPercent: z.number(),
        hardStop: z.boolean(),
        warning: z.boolean(),
        exceeded: z.boolean(),
      })
      .optional(),
    meetings: z
      .object({ inProgress: z.number(), openActions: z.number(), items: z.array(meetingItem) })
      .optional(),
  })
  .meta({ id: "ExecutiveOverview" });
export type ExecutiveOverview = z.infer<typeof executiveOverviewSchema>;
