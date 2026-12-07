import type {
  AlertDetail,
  AlertEscalateWrite,
  AlertList,
  AlertQuery,
  DashboardLayout,
  ExecutiveOverview,
  KpiSeries,
  KpiWrite,
  Meeting,
  MeetingCreate,
  MeetingList,
  MeetingMinutesDraft,
  MeetingTranscript,
  PerformanceCompare,
  PerformanceObjectiveWrite,
  PerformanceOverview,
  ReportDetail,
  ReportList,
  ReportQuery,
  ReportSchedule,
  ReportScheduleWrite,
  ReportSchedules,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { callRpc } from "./agent-runtime";

/** Retire les clés non définies : les fonctions SQL lisent leurs filtres avec `?` et `->>`. */
const clean = <T extends object>(value: T): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

/**
 * Pilotage exécutif côté utilisateur (jeton du PDG) : alertes, rapports, performance, réunions et
 * tableau de bord. Toutes les règles (droits, états, limites) sont appliquées par la base.
 */
export interface ExecutiveStore {
  // Tableau de bord (P70)
  overview(): Promise<ExecutiveOverview>;
  layout(): Promise<DashboardLayout | null>;
  saveLayout(layout: DashboardLayout | null): Promise<void>;
  // Alertes (P75)
  listAlerts(query: AlertQuery): Promise<AlertList>;
  getAlert(id: string): Promise<AlertDetail>;
  qualifyAlert(id: string, qualification: string, note?: string): Promise<void>;
  setAlertStatus(id: string, status: string, note?: string, assigneeId?: string): Promise<void>;
  commentAlert(id: string, note: string): Promise<void>;
  escalateAlert(id: string, data: AlertEscalateWrite): Promise<{ missionId: string | null }>;
  // Rapports (P71–P72)
  listReports(query: Partial<ReportQuery>): Promise<ReportList>;
  getReport(id: string): Promise<ReportDetail>;
  setReportRead(id: string, read: boolean): Promise<void>;
  setReportStatus(id: string, status: "published" | "archived"): Promise<void>;
  listReportSchedules(): Promise<ReportSchedules>;
  saveReportSchedule(id: string | null, data: ReportScheduleWrite): Promise<string>;
  setReportScheduleEnabled(id: string, enabled: boolean): Promise<void>;
  deleteReportSchedule(id: string): Promise<void>;
  runReportScheduleNow(id: string): Promise<string>;
  // Performance (P73)
  performance(includeArchived: boolean): Promise<PerformanceOverview>;
  compare(days: number): Promise<PerformanceCompare>;
  kpiSeries(id: string, days: number): Promise<KpiSeries>;
  saveObjective(id: string | null, data: PerformanceObjectiveWrite): Promise<string>;
  archiveObjective(id: string, archived: boolean): Promise<void>;
  saveKpi(id: string | null, data: KpiWrite): Promise<string>;
  archiveKpi(id: string, archived: boolean): Promise<void>;
  recordKpi(id: string, value: number, measuredAt?: string, note?: string): Promise<void>;
  applyDefaults(agentId: string): Promise<number>;
  // Réunions (P74)
  listMeetings(query: Record<string, unknown>): Promise<MeetingList>;
  getMeeting(id: string): Promise<Meeting>;
  meetingTranscript(id: string): Promise<MeetingTranscript>;
  createMeeting(data: MeetingCreate): Promise<string>;
  updateMeeting(id: string, data: Record<string, unknown>): Promise<void>;
  cancelMeeting(id: string, reason: string): Promise<void>;
  startMeeting(id: string): Promise<string>;
  meetingRound(id: string, data: Record<string, unknown>): Promise<string>;
  closeMeeting(id: string): Promise<string>;
  setAgendaItemStatus(itemId: string, status: string, outcome?: string): Promise<void>;
  saveMeetingAction(
    meetingId: string,
    actionId: string | null,
    data: Record<string, unknown>,
  ): Promise<string>;
  setMeetingActionStatus(id: string, status: string): Promise<void>;
  meetingActionToMission(id: string): Promise<string>;
}

export function createExecutiveStore(client: TypedSupabaseClient): ExecutiveStore {
  const rpc = <T>(fn: string, args: Record<string, unknown> = {}) => callRpc<T>(client, fn, args);
  const run = async (fn: string, args: Record<string, unknown> = {}) => {
    await callRpc(client, fn, args);
  };
  return {
    overview: () => rpc("executive_overview"),
    layout: () => rpc<DashboardLayout | null>("dashboard_layout_get"),
    saveLayout: (layout) => run("dashboard_layout_save", { p_layout: layout }),

    listAlerts: (query) => rpc("alerts_list", { p_filter: clean(query) }),
    getAlert: (id) => rpc("alert_get", { p_id: id }),
    qualifyAlert: (id, qualification, note) =>
      run("alert_qualify", { p_id: id, p_qualification: qualification, p_note: note ?? null }),
    setAlertStatus: (id, status, note, assigneeId) =>
      run("alert_set_status", {
        p_id: id,
        p_status: status,
        p_note: note ?? null,
        p_assignee: assigneeId ?? null,
      }),
    commentAlert: (id, note) => run("alert_comment", { p_id: id, p_note: note }),
    async escalateAlert(id, data) {
      const result = await rpc<{ missionId?: string | null } | string | null>("alert_escalate", {
        p_id: id,
        p_data: clean(data),
      });
      const missionId = typeof result === "string" ? result : (result?.missionId ?? null);
      return { missionId };
    },

    listReports: (query) => rpc("reports_list", { p_filter: clean(query) }),
    getReport: (id) => rpc("report_get", { p_id: id }),
    setReportRead: (id, read) => run("report_set_read", { p_id: id, p_read: read }),
    setReportStatus: (id, status) => run("report_set_status", { p_id: id, p_status: status }),
    listReportSchedules: () => rpc("report_schedules_list"),
    saveReportSchedule: (id, data) =>
      rpc<string>("report_schedule_save", { p_id: id, p_data: clean(data) }),
    setReportScheduleEnabled: (id, enabled) =>
      run("report_schedule_set_enabled", { p_id: id, p_enabled: enabled }),
    deleteReportSchedule: (id) => run("report_schedule_delete", { p_id: id }),
    runReportScheduleNow: (id) => rpc<string>("report_schedule_run_now", { p_id: id }),

    performance: (includeArchived) =>
      rpc("performance_overview", { p_include_archived: includeArchived }),
    compare: (days) => rpc("performance_compare", { p_days: days }),
    kpiSeries: (id, days) => rpc("kpi_series", { p_kpi: id, p_days: days }),
    saveObjective: (id, data) => rpc<string>("objective_save", { p_id: id, p_data: clean(data) }),
    archiveObjective: (id, archived) =>
      run("objective_archive", { p_id: id, p_archived: archived }),
    saveKpi: (id, data) => rpc<string>("kpi_save", { p_id: id, p_data: clean(data) }),
    archiveKpi: (id, archived) => run("kpi_archive", { p_id: id, p_archived: archived }),
    recordKpi: (id, value, measuredAt, note) =>
      run("kpi_record", {
        p_kpi: id,
        p_value: value,
        p_measured_at: measuredAt ?? new Date().toISOString(),
        p_note: note ?? null,
      }),
    applyDefaults: (agentId) => rpc<number>("performance_apply_defaults", { p_agent_id: agentId }),

    listMeetings: (query) => rpc("meetings_list", { p_filter: clean(query) }),
    getMeeting: (id) => rpc("meeting_get", { p_id: id }),
    meetingTranscript: (id) => rpc("meeting_transcript", { p_id: id }),
    createMeeting: (data) => rpc<string>("meeting_create", { p_data: clean(data) }),
    updateMeeting: (id, data) => run("meeting_update", { p_id: id, p_data: clean(data) }),
    cancelMeeting: (id, reason) => run("meeting_cancel", { p_id: id, p_reason: reason }),
    startMeeting: (id) => rpc<string>("meeting_start", { p_id: id }),
    meetingRound: (id, data) => rpc<string>("meeting_round", { p_id: id, p_data: clean(data) }),
    closeMeeting: (id) => rpc<string>("meeting_close", { p_id: id }),
    setAgendaItemStatus: (itemId, status, outcome) =>
      run("meeting_item_set_status", {
        p_item: itemId,
        p_status: status,
        p_outcome: outcome ?? null,
      }),
    saveMeetingAction: (meetingId, actionId, data) =>
      rpc<string>("meeting_action_save", {
        p_meeting: meetingId,
        p_id: actionId,
        p_data: clean(data),
      }),
    setMeetingActionStatus: (id, status) =>
      run("meeting_action_set_status", { p_id: id, p_status: status }),
    meetingActionToMission: (id) => rpc<string>("meeting_action_to_mission", { p_id: id }),
  };
}

// ---------------------------------------------------------------------------
// Moteur de traitement (clé de service) : rapports des directeurs, mesures, réunions, alertes.
// ---------------------------------------------------------------------------
export interface PeriodFacts {
  [key: string]: unknown;
}

export interface ExecutiveJobStore {
  periodFacts(agentId: string, days: number): Promise<PeriodFacts>;
  publishReport(input: {
    agentId: string | null;
    title: string;
    summary: string;
    content: string;
    type: string;
    missionId?: string | null;
    source: "agent" | "auto" | "system" | "meeting";
    periodStart?: string | null;
    periodEnd?: string | null;
    scheduleId?: string | null;
    jobId?: string | null;
  }): Promise<{ id: string; created: boolean }>;
  snapshotKpis(force: boolean): Promise<{ measured: number }>;
  getMeeting(id: string): Promise<Meeting>;
  transcript(id: string): Promise<MeetingTranscript>;
  saveMinutes(
    id: string,
    draft: MeetingMinutesDraft,
  ): Promise<{ actions: number; reportId: string }>;
  raiseAlert(input: {
    source: "system" | "indicator" | "job";
    severity: "info" | "warning" | "critical";
    category: "anomaly" | "event" | "drift" | "risk";
    title: string;
    description: string;
    dedupeKey: string;
    link?: string;
    agentId?: string;
    missionId?: string;
    details?: Record<string, unknown>;
  }): Promise<{ id: string }>;
}

export function createExecutiveJobStore(client: TypedSupabaseClient): ExecutiveJobStore {
  return {
    periodFacts: (agentId, days) =>
      callRpc<PeriodFacts>(client, "agent_period_facts", { p_agent_id: agentId, p_days: days }),
    publishReport: (input) =>
      callRpc(client, "report_publish", {
        p_agent_id: input.agentId,
        p_title: input.title,
        p_summary: input.summary,
        p_content: input.content,
        p_type: input.type,
        p_mission_id: input.missionId ?? null,
        p_source: input.source,
        p_period_start: input.periodStart ?? null,
        p_period_end: input.periodEnd ?? null,
        p_schedule_id: input.scheduleId ?? null,
        p_job_id: input.jobId ?? null,
      }),
    snapshotKpis: async (force) => {
      const result = await callRpc<number | { measured?: number } | null>(
        client,
        "performance_snapshot",
        { p_force: force },
      );
      return { measured: typeof result === "number" ? result : (result?.measured ?? 0) };
    },
    getMeeting: (id) => callRpc(client, "meeting_get", { p_id: id }),
    transcript: (id) => callRpc(client, "meeting_transcript", { p_id: id }),
    saveMinutes: (id, draft) =>
      callRpc(client, "meeting_minutes_save", { p_id: id, p_data: draft }),
    raiseAlert: (input) =>
      callRpc(client, "alert_raise_system", {
        p_source: input.source,
        p_severity: input.severity,
        p_category: input.category,
        p_title: input.title,
        p_description: input.description,
        p_dedupe_key: input.dedupeKey,
        p_link: input.link ?? null,
        p_agent_id: input.agentId ?? null,
        p_mission_id: input.missionId ?? null,
        p_details: input.details ?? {},
      }),
  };
}

export type { ReportSchedule };
