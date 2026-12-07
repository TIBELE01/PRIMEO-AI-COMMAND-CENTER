import type { AccessStore, ExecutiveStore } from "@primeo/integrations/supabase";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-2222-4333-8444-555555555555";
const ITEM = "66666666-7777-4888-8999-000000000000";
const calls: Array<[string, unknown[]]> = [];
const rec =
  <R>(name: string, result: R) =>
  async (...args: unknown[]): Promise<R> => {
    calls.push([name, args]);
    return result;
  };

const NOW = "2027-01-01T00:00:00.000Z";
const alert = {
  id: ID,
  reference: "AL-2027-000001",
  severity: "warning",
  category: "drift",
  title: "Dérive des coûts",
  description: "Au-dessus de la tendance",
  sourceType: "agent",
  agentId: null,
  agentName: null,
  missionId: null,
  missionReference: null,
  status: "open",
  qualification: null,
  assignedAgentId: null,
  assignedAgentName: null,
  escalationMissionId: null,
  escalationMissionReference: null,
  escalatedAt: null,
  linkPath: null,
  occurrences: 2,
  firstSeenAt: NOW,
  lastSeenAt: NOW,
  resolvedAt: null,
  resolutionNote: null,
  details: null,
};
const report = {
  id: ID,
  type: "weekly",
  status: "published",
  title: "Rapport hebdo",
  summary: "Résumé",
  source: "auto",
  periodStart: null,
  periodEnd: null,
  publishedAt: NOW,
  readAt: null,
  createdAt: NOW,
  department: { id: ID, name: "Direction" },
  author: { id: ID, name: "Agent", title: "Directeur" },
  mission: null,
  scheduleId: null,
  jobId: null,
};
const meeting = {
  id: ID,
  reference: "RD-2027-000001",
  title: "Revue",
  objective: null,
  status: "planned",
  conversationId: ID,
  scheduledAt: null,
  startedAt: null,
  endedAt: null,
  busy: false,
  busyJobId: null,
  lastError: null,
  summary: null,
  minutes: null,
  decisions: [],
  reportId: null,
  roundsCount: 0,
  cancelReason: null,
  createdAt: NOW,
  participants: [],
  agenda: [],
  actions: [],
};

const store = {
  overview: rec("overview", { generatedAt: NOW, alerts: undefined }),
  layout: rec("layout", { widgets: [{ id: "alerts", visible: true, size: "full" }] }),
  saveLayout: rec("saveLayout", undefined),
  listAlerts: rec("listAlerts", {
    total: 1,
    counts: {
      active: 1,
      critical: 0,
      warning: 1,
      info: 0,
      escalated: 0,
      unqualified: 1,
      closed24h: 0,
    },
    items: [alert],
  }),
  getAlert: rec("getAlert", { ...alert, events: [] }),
  qualifyAlert: rec("qualifyAlert", undefined),
  setAlertStatus: rec("setAlertStatus", undefined),
  commentAlert: rec("commentAlert", undefined),
  escalateAlert: rec("escalateAlert", { missionId: ID }),
  listReports: rec("listReports", { total: 1, unread: 1, byType: { weekly: 1 }, items: [report] }),
  getReport: rec("getReport", { ...report, content: "# Titre\n\nContenu" }),
  setReportRead: rec("setReportRead", undefined),
  setReportStatus: rec("setReportStatus", undefined),
  listReportSchedules: rec("listReportSchedules", { items: [] }),
  saveReportSchedule: rec("saveReportSchedule", ID),
  setReportScheduleEnabled: rec("setReportScheduleEnabled", undefined),
  deleteReportSchedule: rec("deleteReportSchedule", undefined),
  runReportScheduleNow: rec("runReportScheduleNow", ID),
  performance: rec("performance", { scopes: [], generatedAt: NOW }),
  compare: rec("compare", { days: 30, metrics: [], rows: [] }),
  kpiSeries: rec("kpiSeries", {
    kpiId: ID,
    name: "KPI",
    unit: "%",
    targetValue: 90,
    direction: "higher_is_better",
    points: [],
  }),
  saveObjective: rec("saveObjective", ID),
  archiveObjective: rec("archiveObjective", undefined),
  saveKpi: rec("saveKpi", ID),
  archiveKpi: rec("archiveKpi", undefined),
  recordKpi: rec("recordKpi", undefined),
  applyDefaults: rec("applyDefaults", 3),
  listMeetings: rec("listMeetings", {
    total: 0,
    counts: { planned: 0, inProgress: 0, completed: 0, openActions: 0 },
    items: [],
  }),
  getMeeting: rec("getMeeting", meeting),
  meetingTranscript: rec("meetingTranscript", { messages: [] }),
  createMeeting: rec("createMeeting", ID),
  updateMeeting: rec("updateMeeting", undefined),
  cancelMeeting: rec("cancelMeeting", undefined),
  startMeeting: rec("startMeeting", ID),
  meetingRound: rec("meetingRound", ID),
  closeMeeting: rec("closeMeeting", ID),
  setAgendaItemStatus: rec("setAgendaItemStatus", undefined),
  saveMeetingAction: rec("saveMeetingAction", ID),
  setMeetingActionStatus: rec("setMeetingActionStatus", undefined),
  meetingActionToMission: rec("meetingActionToMission", ID),
} as unknown as ExecutiveStore;

const ALL_PERMS = [
  "alerts.read",
  "alerts.manage",
  "performance.read",
  "performance.manage",
  "reports.read",
  "reports.manage",
  "meetings.read",
  "meetings.manage",
];
const access = (executive: boolean): AccessStore =>
  ({
    myPermissions: async () => (executive ? ALL_PERMS : ["agents.read"]),
  }) as unknown as AccessStore;

describe("API pilotage exécutif (P70–P75)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createAccessStore: (token: string) => access(decodeJwt(token).sub === EXECUTIVE_ID),
        createExecutiveStore: () => store,
        abuseLimits: {
          generalPerMinute: 100000,
          sensitivePerMinute: 100000,
          userSensitivePerMinute: 100000,
          authFailuresPer5Min: 100000,
        },
      } as never,
    );
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  const send = async (
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    payload?: unknown,
    userId = EXECUTIVE_ID,
    anonymous = false,
  ) =>
    app.inject({
      method,
      url,
      remoteAddress: userId === OBSERVER_ID ? "10.0.0.2" : "10.0.0.1",
      headers: anonymous ? {} : { authorization: `Bearer ${await auth.token(userId)}` },
      ...(payload === undefined ? {} : { payload: payload as never }),
    });

  // Toutes les routes réservées : refusées sans jeton (401) et sans le droit côté serveur (403).
  const GUARDED: [string, string, unknown?][] = [
    ["GET", "/alerts"],
    ["GET", `/alerts/${ID}`],
    ["POST", `/alerts/${ID}/qualify`, { qualification: "confirmed" }],
    ["POST", `/alerts/${ID}/status`, { status: "resolved" }],
    ["POST", `/alerts/${ID}/comments`, { note: "Vu" }],
    ["POST", `/alerts/${ID}/escalate`, { note: "À arbitrer" }],
    ["GET", "/reports"],
    ["GET", "/reports/export"],
    ["GET", `/reports/${ID}`],
    ["PUT", `/reports/${ID}/read`, { read: true }],
    ["PUT", `/reports/${ID}/status`, { status: "archived" }],
    ["GET", "/report-schedules"],
    ["POST", "/report-schedules", { agentId: ID, period: "weekly", weekday: 1 }],
    ["PUT", `/report-schedules/${ID}`, { agentId: ID, period: "daily" }],
    ["PUT", `/report-schedules/${ID}/enabled`, { enabled: false }],
    ["POST", `/report-schedules/${ID}/run`],
    ["DELETE", `/report-schedules/${ID}`],
    ["GET", "/performance"],
    ["GET", "/performance/compare"],
    ["GET", `/performance/kpis/${ID}/series`],
    ["POST", "/performance/objectives", { agentId: ID, title: "Livrer" }],
    ["PUT", `/performance/objectives/${ID}`, { agentId: ID, title: "Livrer" }],
    ["PUT", `/performance/objectives/${ID}/archive`, { archived: true }],
    ["POST", "/performance/kpis", { agentId: ID, name: "KPI", unit: "%", targetValue: 90 }],
    ["PUT", `/performance/kpis/${ID}`, { agentId: ID, name: "KPI", unit: "%", targetValue: 90 }],
    ["PUT", `/performance/kpis/${ID}/archive`, { archived: true }],
    ["POST", `/performance/kpis/${ID}/measurements`, { value: 5 }],
    ["POST", `/performance/agents/${ID}/defaults`],
    ["GET", "/meetings"],
    ["POST", "/meetings", { title: "Revue", agentIds: [ID, ITEM], agenda: [{ title: "Budget" }] }],
    ["GET", `/meetings/${ID}`],
    ["GET", `/meetings/${ID}/transcript`],
    ["PUT", `/meetings/${ID}`, { title: "Autre titre" }],
    ["POST", `/meetings/${ID}/start`],
    ["POST", `/meetings/${ID}/rounds`, { instruction: "Votre avis ?" }],
    ["PUT", `/meetings/${ID}/agenda/${ITEM}`, { status: "discussed" }],
    ["POST", `/meetings/${ID}/close`],
    ["POST", `/meetings/${ID}/cancel`, { reason: "Reportée" }],
    ["POST", `/meetings/${ID}/actions`, { title: "Préparer le plan" }],
    ["PUT", `/meetings/${ID}/actions/${ITEM}`, { title: "Préparer le plan" }],
    ["PUT", `/meeting-actions/${ID}/status`, { status: "done" }],
    ["POST", `/meeting-actions/${ID}/mission`],
  ];
  const PERSONAL: [string, string, unknown?][] = [
    ["GET", "/dashboard"],
    ["GET", "/dashboard/layout"],
    ["PUT", "/dashboard/layout", { widgets: [] }],
    ["DELETE", "/dashboard/layout"],
  ];

  it.each([...GUARDED, ...PERSONAL])(
    "%s %s : refusé sans jeton (401)",
    async (method, url, body) => {
      expect((await send(method as "GET", url, body, EXECUTIVE_ID, true)).statusCode).toBe(401);
    },
  );

  it.each(GUARDED)("%s %s : refusé sans le droit côté serveur (403)", async (method, url, body) => {
    expect((await send(method as "GET", url, body, OBSERVER_ID)).statusCode).toBe(403);
  });

  it("n'appelle jamais le magasin quand le droit manque", () => {
    expect(calls).toHaveLength(0);
  });

  it("tableau de bord : accessible à tout utilisateur connecté, mise en page enregistrée puis rétablie", async () => {
    expect((await send("GET", "/dashboard", undefined, OBSERVER_ID)).statusCode).toBe(200);
    expect((await send("GET", "/dashboard/layout")).json()).toMatchObject({
      layout: { widgets: [{ id: "alerts" }] },
    });
    expect(
      (await send("PUT", "/dashboard/layout", { widgets: [{ id: "alerts", visible: false }] }))
        .statusCode,
    ).toBe(200);
    // Un widget inconnu est refusé avant d'atteindre la base.
    expect(
      (await send("PUT", "/dashboard/layout", { widgets: [{ id: "inconnu", visible: true }] }))
        .statusCode,
    ).toBe(400);
    expect((await send("DELETE", "/dashboard/layout")).statusCode).toBe(200);
    expect(calls.filter(([name]) => name === "saveLayout")).toHaveLength(2);
  });

  it("alertes : liste filtrée, qualification, traitement, escalade", async () => {
    const list = await send("GET", "/alerts?scope=active&severity=warning&limit=10");
    expect(list.statusCode).toBe(200);
    expect(list.json().items[0]).toMatchObject({ reference: "AL-2027-000001", occurrences: 2 });
    expect(calls.find(([name]) => name === "listAlerts")![1][0]).toMatchObject({
      scope: "active",
      severity: "warning",
      limit: 10,
    });
    expect((await send("GET", "/alerts?severity=bleu")).statusCode).toBe(400);
    expect(
      (await send("POST", `/alerts/${ID}/qualify`, { qualification: "false_positive" })).statusCode,
    ).toBe(200);
    expect((await send("POST", `/alerts/${ID}/qualify`, { qualification: "x" })).statusCode).toBe(
      400,
    );
    expect((await send("POST", `/alerts/${ID}/status`, { status: "resolved" })).statusCode).toBe(
      200,
    );
    const escalated = await send("POST", `/alerts/${ID}/escalate`, {
      note: "À arbitrer",
      createMission: true,
    });
    expect(escalated.json()).toEqual({ missionId: ID });
    expect((await send("POST", `/alerts/${ID}/escalate`, { note: "x" })).statusCode).toBe(400);
  });

  it("rapports : liste, lecture, export Markdown / JSON / CSV", async () => {
    expect((await send("GET", "/reports?types=weekly,daily&status=all")).statusCode).toBe(200);
    expect(calls.find(([name]) => name === "listReports")![1][0]).toMatchObject({
      types: ["weekly", "daily"],
      status: "all",
    });
    expect((await send("GET", "/reports?types=inconnu")).statusCode).toBe(400);
    expect((await send("GET", `/reports/${ID}`)).json()).toMatchObject({
      content: "# Titre\n\nContenu",
    });

    const csv = await send("GET", "/reports/export?format=csv");
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.headers["content-disposition"]).toContain("attachment");
    expect(csv.body).toContain("Rapport hebdo");

    const md = await send("GET", "/reports/export?format=md");
    expect(md.headers["content-type"]).toContain("text/markdown");
    expect(md.body).toContain("# Rapport hebdo");
    expect(md.body).toContain("Auteur : Agent (Direction)");

    const json = await send("GET", "/reports/export?format=json");
    expect(JSON.parse(json.body).reports[0]).toMatchObject({ title: "Rapport hebdo" });
  });

  it("planification des rapports : validée puis mise en file", async () => {
    expect(
      (await send("POST", "/report-schedules", { agentId: ID, period: "weekly", weekday: 1 }))
        .statusCode,
    ).toBe(201);
    expect(
      (await send("POST", "/report-schedules", { agentId: ID, period: "weekly", weekday: 9 }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send("POST", "/report-schedules", { agentId: ID, period: "annuel" })).statusCode,
    ).toBe(400);
    const run = await send("POST", `/report-schedules/${ID}/run`);
    expect(run.statusCode).toBe(202);
    expect(run.json()).toEqual({ jobId: ID });
  });

  it("performance : objectifs, indicateurs et mesures validés", async () => {
    expect((await send("GET", "/performance?includeArchived=true")).statusCode).toBe(200);
    expect(calls.find(([name]) => name === "performance")![1][0]).toBe(true);
    expect(
      (await send("POST", "/performance/objectives", { agentId: ID, title: "ab" })).statusCode,
    ).toBe(400);
    expect(
      (
        await send("POST", "/performance/kpis", {
          agentId: ID,
          name: "KPI",
          unit: "%",
          targetValue: "beaucoup",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await send("POST", "/performance/kpis", {
          agentId: ID,
          name: "Ponctualité",
          unit: "%",
          targetValue: 90,
          metric: "on_time_rate",
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (await send("POST", `/performance/kpis/${ID}/measurements`, { value: 12 })).statusCode,
    ).toBe(200);
    expect((await send("POST", `/performance/agents/${ID}/defaults`)).json()).toEqual({
      applied: 3,
    });
    expect((await send("GET", "/performance/compare?days=400")).statusCode).toBe(200);
  });

  it("réunions : convocation validée, tours, clôture, actions", async () => {
    expect(
      (
        await send("POST", "/meetings", {
          title: "Revue",
          agentIds: [ID],
          agenda: [{ title: "Budget" }],
        })
      ).statusCode,
    ).toBe(400); // au moins deux directeurs
    expect(
      (await send("POST", "/meetings", { title: "Revue", agentIds: [ID, ITEM], agenda: [] }))
        .statusCode,
    ).toBe(400); // au moins un point
    expect(
      (
        await send("POST", "/meetings", {
          title: "Revue",
          agentIds: [ID, ITEM],
          agenda: [{ title: "Budget" }],
        })
      ).statusCode,
    ).toBe(201);
    expect((await send("POST", `/meetings/${ID}/start`)).statusCode).toBe(202);
    expect((await send("POST", `/meetings/${ID}/rounds`, {})).statusCode).toBe(400);
    expect(
      (
        await send("POST", `/meetings/${ID}/rounds`, {
          instruction: "Vos positions ?",
          mentions: ["dg"],
        })
      ).statusCode,
    ).toBe(202);
    expect((await send("POST", `/meetings/${ID}/close`)).statusCode).toBe(202);
    expect((await send("POST", `/meetings/${ID}/cancel`, { reason: "" })).statusCode).toBe(400);
    expect((await send("POST", `/meeting-actions/${ID}/mission`)).json()).toEqual({
      missionId: ID,
    });
    expect((await send("GET", `/meetings/${ID}`)).json()).toMatchObject({
      reference: "RD-2027-000001",
    });
  });
});
