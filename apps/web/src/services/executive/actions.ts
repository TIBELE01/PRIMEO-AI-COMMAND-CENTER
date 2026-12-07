"use server";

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
  MeetingTranscript,
  PerformanceCompare,
  PerformanceObjectiveWrite,
  PerformanceOverview,
  ReportDetail,
  ReportList,
  ReportQuery,
  ReportScheduleWrite,
  ReportSchedules,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

type Done = ActionResult<{ ok: true }>;
const okDone = { ok: true as const };

async function mutate<T>(
  tag: string,
  message: string,
  path: string,
  fn: () => Promise<T>,
): Promise<ActionResult<T>> {
  const result = await runAction(tag, message, fn);
  if (result.ok) revalidatePath(path);
  return result;
}

// ---------------------------------------------------------------- Tableau de bord
export async function refreshOverviewAction(): Promise<ActionResult<ExecutiveOverview>> {
  return runAction("dashboard", "Actualisation impossible.", () => api.fetchOverview());
}
export async function saveDashboardLayoutAction(layout: DashboardLayout): Promise<Done> {
  return mutate("dashboard", "Mise en page non enregistrée.", "/", async () => {
    await api.saveDashboardLayout(layout);
    return okDone;
  });
}
export async function resetDashboardLayoutAction(): Promise<Done> {
  return mutate("dashboard", "Réinitialisation impossible.", "/", async () => {
    await api.resetDashboardLayout();
    return okDone;
  });
}

// ---------------------------------------------------------------- Alertes
export async function listAlertsAction(
  query: Partial<AlertQuery>,
): Promise<ActionResult<AlertList>> {
  return runAction("alerts", "Actualisation impossible.", () => api.fetchAlerts(query));
}
export async function getAlertAction(id: string): Promise<ActionResult<AlertDetail>> {
  return runAction("alerts", "Alerte introuvable.", () => api.fetchAlert(id));
}
export async function qualifyAlertAction(
  id: string,
  qualification: string,
  note?: string,
): Promise<Done> {
  return mutate("alerts", "Qualification impossible.", "/alerts", async () => {
    await api.qualifyAlert(id, qualification, note);
    return okDone;
  });
}
export async function setAlertStatusAction(
  id: string,
  status: string,
  note?: string,
): Promise<Done> {
  return mutate("alerts", "Changement de statut impossible.", "/alerts", async () => {
    await api.setAlertStatus(id, status, note);
    return okDone;
  });
}
export async function commentAlertAction(id: string, note: string): Promise<Done> {
  return mutate("alerts", "Commentaire non enregistré.", "/alerts", async () => {
    await api.commentAlert(id, note);
    return okDone;
  });
}
export async function escalateAlertAction(
  id: string,
  body: AlertEscalateWrite,
): Promise<ActionResult<{ missionId: string | null }>> {
  return mutate("alerts", "Escalade impossible.", "/alerts", async () => {
    const result = await api.escalateAlert(id, body);
    return { missionId: result.missionId ?? null };
  });
}

// ---------------------------------------------------------------- Rapports
export async function listReportsAction(
  query: Partial<ReportQuery>,
): Promise<ActionResult<ReportList>> {
  return runAction("reports", "Actualisation impossible.", () => api.fetchReports(query));
}
export async function getReportAction(id: string): Promise<ActionResult<ReportDetail>> {
  return runAction("reports", "Rapport introuvable.", () => api.fetchReport(id));
}
export async function setReportReadAction(id: string, read: boolean): Promise<Done> {
  return mutate("reports", "Action impossible.", "/reports", async () => {
    await api.setReportRead(id, read);
    return okDone;
  });
}
export async function setReportStatusAction(
  id: string,
  status: "published" | "archived",
): Promise<Done> {
  return mutate("reports", "Action impossible.", "/reports", async () => {
    await api.setReportStatus(id, status);
    return okDone;
  });
}
export async function listReportSchedulesAction(): Promise<ActionResult<ReportSchedules>> {
  return runAction("reports", "Actualisation impossible.", () => api.fetchReportSchedules());
}
export async function createReportScheduleAction(body: ReportScheduleWrite): Promise<Done> {
  return mutate("reports", "Planification impossible.", "/reports", async () => {
    await api.createReportSchedule(body);
    return okDone;
  });
}
export async function setReportScheduleEnabledAction(id: string, enabled: boolean): Promise<Done> {
  return mutate("reports", "Action impossible.", "/reports", async () => {
    await api.setReportScheduleEnabled(id, enabled);
    return okDone;
  });
}
export async function deleteReportScheduleAction(id: string): Promise<Done> {
  return mutate("reports", "Suppression impossible.", "/reports", async () => {
    await api.deleteReportSchedule(id);
    return okDone;
  });
}
export async function runReportScheduleNowAction(id: string): Promise<Done> {
  return mutate("reports", "Lancement impossible.", "/reports", async () => {
    await api.runReportScheduleNow(id);
    return okDone;
  });
}

// ---------------------------------------------------------------- Performance
export async function refreshPerformanceAction(
  includeArchived: boolean,
): Promise<ActionResult<PerformanceOverview>> {
  return runAction("performance", "Actualisation impossible.", () =>
    api.fetchPerformance(includeArchived),
  );
}
export async function compareAction(days: number): Promise<ActionResult<PerformanceCompare>> {
  return runAction("performance", "Comparaison impossible.", () => api.fetchCompare(days));
}
export async function kpiSeriesAction(id: string, days: number): Promise<ActionResult<KpiSeries>> {
  return runAction("performance", "Courbe indisponible.", () => api.fetchKpiSeries(id, days));
}
export async function createObjectiveAction(body: PerformanceObjectiveWrite): Promise<Done> {
  return mutate("performance", "Objectif non créé.", "/performance", async () => {
    await api.createObjective(body);
    return okDone;
  });
}
export async function archiveObjectiveAction(id: string, archived: boolean): Promise<Done> {
  return mutate("performance", "Action impossible.", "/performance", async () => {
    await api.archiveObjective(id, archived);
    return okDone;
  });
}
export async function createKpiAction(body: KpiWrite): Promise<Done> {
  return mutate("performance", "Indicateur non créé.", "/performance", async () => {
    await api.createKpi(body);
    return okDone;
  });
}
export async function archiveKpiAction(id: string, archived: boolean): Promise<Done> {
  return mutate("performance", "Action impossible.", "/performance", async () => {
    await api.archiveKpi(id, archived);
    return okDone;
  });
}
export async function recordKpiAction(id: string, value: number, note?: string): Promise<Done> {
  return mutate("performance", "Mesure non enregistrée.", "/performance", async () => {
    await api.recordKpi(id, value, note);
    return okDone;
  });
}
export async function applyDefaultsAction(
  agentId: string,
): Promise<ActionResult<{ applied: number }>> {
  return mutate("performance", "Application impossible.", "/performance", () =>
    api.applyPerformanceDefaults(agentId),
  );
}

// ---------------------------------------------------------------- Réunions
export async function listMeetingsAction(): Promise<ActionResult<MeetingList>> {
  return runAction("meetings", "Actualisation impossible.", () => api.fetchMeetings());
}
export async function getMeetingAction(id: string): Promise<ActionResult<Meeting>> {
  return runAction("meetings", "Réunion introuvable.", () => api.fetchMeeting(id));
}
export async function meetingTranscriptAction(
  id: string,
): Promise<ActionResult<MeetingTranscript>> {
  return runAction("meetings", "Transcription indisponible.", () => api.fetchMeetingTranscript(id));
}
export async function createMeetingAction(
  body: MeetingCreate,
): Promise<ActionResult<{ id: string }>> {
  return mutate("meetings", "Réunion non créée.", "/meetings", () => api.createMeeting(body));
}
export async function startMeetingAction(id: string): Promise<Done> {
  return mutate("meetings", "Démarrage impossible.", "/meetings", async () => {
    await api.startMeeting(id);
    return okDone;
  });
}
export async function meetingRoundAction(id: string, body: Record<string, unknown>): Promise<Done> {
  return mutate("meetings", "Tour de parole impossible.", "/meetings", async () => {
    await api.meetingRound(id, body);
    return okDone;
  });
}
export async function closeMeetingAction(id: string): Promise<Done> {
  return mutate("meetings", "Clôture impossible.", "/meetings", async () => {
    await api.closeMeeting(id);
    return okDone;
  });
}
export async function cancelMeetingAction(id: string, reason: string): Promise<Done> {
  return mutate("meetings", "Annulation impossible.", "/meetings", async () => {
    await api.cancelMeeting(id, reason);
    return okDone;
  });
}
export async function setAgendaItemStatusAction(
  meetingId: string,
  itemId: string,
  status: string,
  outcome?: string,
): Promise<Done> {
  return mutate("meetings", "Action impossible.", "/meetings", async () => {
    await api.setAgendaItemStatus(meetingId, itemId, status, outcome);
    return okDone;
  });
}
export async function addMeetingActionAction(
  meetingId: string,
  body: Record<string, unknown>,
): Promise<Done> {
  return mutate("meetings", "Action non ajoutée.", "/meetings", async () => {
    await api.addMeetingAction(meetingId, body);
    return okDone;
  });
}
export async function setMeetingActionStatusAction(id: string, status: string): Promise<Done> {
  return mutate("meetings", "Action impossible.", "/meetings", async () => {
    await api.setMeetingActionStatus(id, status);
    return okDone;
  });
}
export async function meetingActionToMissionAction(
  id: string,
): Promise<ActionResult<{ missionId: string }>> {
  return mutate("meetings", "Création de la mission impossible.", "/meetings", async () => {
    const result = await api.meetingActionToMission(id);
    return { missionId: result.missionId };
  });
}
