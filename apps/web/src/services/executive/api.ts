import "server-only";

import {
  alertDetailSchema,
  alertListSchema,
  dashboardLayoutResponseSchema,
  executiveOverviewSchema,
  kpiSeriesSchema,
  meetingJobSchema,
  meetingListSchema,
  meetingSchema,
  meetingTranscriptSchema,
  performanceCompareSchema,
  performanceOverviewSchema,
  reportDetailSchema,
  reportListSchema,
  reportSchedulesSchema,
  type AlertEscalateWrite,
  type AlertQuery,
  type DashboardLayout,
  type KpiWrite,
  type MeetingCreate,
  type PerformanceObjectiveWrite,
  type ReportQuery,
  type ReportScheduleWrite,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const ok = z.object({ ok: z.literal(true) });
const idResult = z.object({ id: z.uuid() });
const applied = z.object({ applied: z.number() });
const escalation = z.object({ missionId: z.uuid().nullable().optional() }).passthrough();

type Query = Record<string, string | number | boolean | undefined>;
const q = (value: object): Query => value as Query;

// ---------------------------------------------------------------- Tableau de bord
export const fetchOverview = () => callApi("/dashboard", { schema: executiveOverviewSchema });
export const fetchDashboardLayout = () =>
  callApi("/dashboard/layout", { schema: dashboardLayoutResponseSchema });
export const saveDashboardLayout = (layout: DashboardLayout) =>
  callApi("/dashboard/layout", { schema: ok, method: "PUT", body: layout });
export const resetDashboardLayout = () =>
  callApi("/dashboard/layout", { schema: ok, method: "DELETE" });

// ---------------------------------------------------------------- Alertes
export const fetchAlerts = (query: Partial<AlertQuery>) =>
  callApi("/alerts", { schema: alertListSchema, query: q(query) });
export const fetchAlert = (id: string) => callApi(`/alerts/${id}`, { schema: alertDetailSchema });
export const qualifyAlert = (id: string, qualification: string, note?: string) =>
  callApi(`/alerts/${id}/qualify`, {
    schema: ok,
    method: "POST",
    body: { qualification, ...(note ? { note } : {}) },
  });
export const setAlertStatus = (id: string, status: string, note?: string) =>
  callApi(`/alerts/${id}/status`, {
    schema: ok,
    method: "POST",
    body: { status, ...(note ? { note } : {}) },
  });
export const commentAlert = (id: string, note: string) =>
  callApi(`/alerts/${id}/comments`, { schema: ok, method: "POST", body: { note } });
export const escalateAlert = (id: string, body: AlertEscalateWrite) =>
  callApi(`/alerts/${id}/escalate`, { schema: escalation, method: "POST", body });

// ---------------------------------------------------------------- Rapports
export const fetchReports = (query: Partial<ReportQuery>) =>
  callApi("/reports", {
    schema: reportListSchema,
    query: q({ ...query, types: query.types?.join(",") }),
  });
export const fetchReport = (id: string) =>
  callApi(`/reports/${id}`, { schema: reportDetailSchema });
export const setReportRead = (id: string, read: boolean) =>
  callApi(`/reports/${id}/read`, { schema: ok, method: "PUT", body: { read } });
export const setReportStatus = (id: string, status: "published" | "archived") =>
  callApi(`/reports/${id}/status`, { schema: ok, method: "PUT", body: { status } });
export const fetchReportSchedules = () =>
  callApi("/report-schedules", { schema: reportSchedulesSchema });
export const createReportSchedule = (body: ReportScheduleWrite) =>
  callApi("/report-schedules", { schema: idResult, method: "POST", body });
export const setReportScheduleEnabled = (id: string, enabled: boolean) =>
  callApi(`/report-schedules/${id}/enabled`, { schema: ok, method: "PUT", body: { enabled } });
export const deleteReportSchedule = (id: string) =>
  callApi(`/report-schedules/${id}`, { schema: ok, method: "DELETE" });
export const runReportScheduleNow = (id: string) =>
  callApi(`/report-schedules/${id}/run`, { schema: meetingJobSchema, method: "POST" });

// ---------------------------------------------------------------- Performance
export const fetchPerformance = (includeArchived: boolean) =>
  callApi("/performance", {
    schema: performanceOverviewSchema,
    query: { includeArchived },
  });
export const fetchCompare = (days: number) =>
  callApi("/performance/compare", { schema: performanceCompareSchema, query: { days } });
export const fetchKpiSeries = (id: string, days: number) =>
  callApi(`/performance/kpis/${id}/series`, { schema: kpiSeriesSchema, query: { days } });
export const createObjective = (body: PerformanceObjectiveWrite) =>
  callApi("/performance/objectives", { schema: idResult, method: "POST", body });
export const archiveObjective = (id: string, archived: boolean) =>
  callApi(`/performance/objectives/${id}/archive`, {
    schema: ok,
    method: "PUT",
    body: { archived },
  });
export const createKpi = (body: KpiWrite) =>
  callApi("/performance/kpis", { schema: idResult, method: "POST", body });
export const archiveKpi = (id: string, archived: boolean) =>
  callApi(`/performance/kpis/${id}/archive`, { schema: ok, method: "PUT", body: { archived } });
export const recordKpi = (id: string, value: number, note?: string) =>
  callApi(`/performance/kpis/${id}/measurements`, {
    schema: ok,
    method: "POST",
    body: { value, ...(note ? { note } : {}) },
  });
export const applyPerformanceDefaults = (agentId: string) =>
  callApi(`/performance/agents/${agentId}/defaults`, { schema: applied, method: "POST" });

// ---------------------------------------------------------------- Réunions
export const fetchMeetings = (query: Query = {}) =>
  callApi("/meetings", { schema: meetingListSchema, query });
export const fetchMeeting = (id: string) => callApi(`/meetings/${id}`, { schema: meetingSchema });
export const fetchMeetingTranscript = (id: string) =>
  callApi(`/meetings/${id}/transcript`, { schema: meetingTranscriptSchema });
export const createMeeting = (body: MeetingCreate) =>
  callApi("/meetings", { schema: idResult, method: "POST", body });
export const startMeeting = (id: string) =>
  callApi(`/meetings/${id}/start`, { schema: meetingJobSchema, method: "POST" });
export const meetingRound = (id: string, body: Record<string, unknown>) =>
  callApi(`/meetings/${id}/rounds`, { schema: meetingJobSchema, method: "POST", body });
export const closeMeeting = (id: string) =>
  callApi(`/meetings/${id}/close`, { schema: meetingJobSchema, method: "POST" });
export const cancelMeeting = (id: string, reason: string) =>
  callApi(`/meetings/${id}/cancel`, { schema: ok, method: "POST", body: { reason } });
export const setAgendaItemStatus = (
  meetingId: string,
  itemId: string,
  status: string,
  outcome?: string,
) =>
  callApi(`/meetings/${meetingId}/agenda/${itemId}`, {
    schema: ok,
    method: "PUT",
    body: { status, ...(outcome ? { outcome } : {}) },
  });
export const addMeetingAction = (meetingId: string, body: Record<string, unknown>) =>
  callApi(`/meetings/${meetingId}/actions`, { schema: idResult, method: "POST", body });
export const setMeetingActionStatus = (id: string, status: string) =>
  callApi(`/meeting-actions/${id}/status`, { schema: ok, method: "PUT", body: { status } });
export const meetingActionToMission = (id: string) =>
  callApi(`/meeting-actions/${id}/mission`, {
    schema: z.object({ missionId: z.uuid() }).passthrough(),
    method: "POST",
  });
