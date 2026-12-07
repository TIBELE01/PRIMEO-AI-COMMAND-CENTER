import type { AccessStore, MissionOperationsStore } from "@primeo/integrations/supabase";
import type { MissionAnalytics, MissionSchedule, MissionTemplate } from "@primeo/shared";
import { resolveSettings, validateOutput } from "@primeo/agent-system";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-2222-4333-8444-555555555555";
const AGENT = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const iso = "2026-06-01T10:00:00.000Z";

const template: MissionTemplate = {
  id: ID,
  name: "Revue hebdo",
  description: null,
  departmentId: null,
  departmentName: null,
  title: "Revue des ventes",
  missionDescription: null,
  objective: null,
  deliverable: null,
  priority: "normal",
  dueOffsetDays: 7,
  assignments: [{ agentId: AGENT, role: "lead", displayName: "Clara", title: "Directrice" }],
  createdAt: iso,
  updatedAt: iso,
};
const schedule: MissionSchedule = {
  id: ID,
  name: "Chaque lundi",
  templateId: ID,
  templateName: "Revue hebdo",
  frequency: "weekly",
  weekday: 1,
  monthDay: null,
  runTime: "08:00",
  timezone: "Europe/Paris",
  isEnabled: true,
  nextRunAt: iso,
  lastRunAt: null,
  occurrences: 0,
  description: "Chaque lundi à 08:00",
  createdAt: iso,
};
const analytics: MissionAnalytics = {
  from: iso,
  to: iso,
  bucket: "week",
  total: 3,
  byStatus: { completed: 1 },
  byPriority: { high: 3 },
  completed: 1,
  blocked: 0,
  late: 1,
  dueTracked: 1,
  onTime: 1,
  onTimeRate: 100,
  avgProcessingHours: 10,
  byDirector: [],
  byPeriod: [],
  lateMissions: [],
  blockedMissions: [],
};

const calls: [string, unknown[]][] = [];
const record =
  <A extends unknown[], R>(name: string, result: R) =>
  async (...args: A): Promise<R> => {
    calls.push([name, args]);
    return result;
  };
const store: MissionOperationsStore = {
  orgChart: record("orgChart", { generalDirectorId: null, items: [] }),
  agentTasks: record("agentTasks", { items: [] }),
  missionTree: record("missionTree", { items: [] }),
  listDeliveries: record("listDeliveries", { items: [], pendingCount: 2 }),
  submitDeliverable: record("submitDeliverable", ID),
  reviewDeliverable: record("reviewDeliverable", undefined),
  listTemplates: record("listTemplates", [template]),
  getTemplate: async (id) => (id === ID ? template : null),
  saveTemplate: record("saveTemplate", ID),
  templateFromMission: record("templateFromMission", ID),
  deleteTemplate: record("deleteTemplate", undefined),
  launchTemplate: record("launchTemplate", ID),
  listSchedules: record("listSchedules", [schedule]),
  saveSchedule: record("saveSchedule", ID),
  setScheduleEnabled: record("setScheduleEnabled", undefined),
  deleteSchedule: record("deleteSchedule", undefined),
  runDueSchedules: record("runDueSchedules", 2),
  addComment: record("addComment", ID),
  deleteComment: record("deleteComment", undefined),
  analytics: record("analytics", analytics),
};

const access = (executive: boolean): AccessStore =>
  ({
    async myPermissions() {
      return executive ? ["missions.read", "missions.manage", "agents.read"] : ["missions.read"];
    },
  }) as unknown as AccessStore;

describe("API — livrables, modèles, récurrence, discussion, analytique", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const as = async (userId: string) => ({ authorization: `Bearer ${await auth.token(userId)}` });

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
        createAccessStore: (token) => access(decodeJwt(token).sub === EXECUTIVE_ID),
        createMissionOperationsStore: () => store,
        createOutputGuard: () => ({
          validate: async (subject: Parameters<typeof validateOutput>[0]) =>
            validateOutput(subject, resolveSettings()),
        }),
      },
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
  ) =>
    app.inject({
      method,
      url,
      headers: await as(userId),
      ...(payload === undefined ? {} : { payload: payload as never }),
    });

  const WRITES: [string, string, unknown][] = [
    ["POST", `/missions/${ID}/deliverables`, { kind: "report", title: "T", content: "C" }],
    ["POST", `/mission-deliverables/${ID}/review`, { decision: "approve" }],
    ["POST", "/mission-templates", { name: "N", title: "T" }],
    ["PUT", `/mission-templates/${ID}`, { name: "N", title: "T" }],
    ["DELETE", `/mission-templates/${ID}`, undefined],
    ["POST", `/mission-templates/${ID}/launch`, {}],
    ["POST", `/missions/${ID}/template`, { name: "N" }],
    ["POST", "/mission-schedules", { name: "N", templateId: ID, frequency: "daily" }],
    ["PUT", `/mission-schedules/${ID}/enabled`, { isEnabled: false }],
    ["DELETE", `/mission-schedules/${ID}`, undefined],
    ["POST", "/mission-schedules/run-due", undefined],
    ["POST", `/missions/${ID}/thread-comments`, { body: "Bonjour" }],
    ["DELETE", `/mission-comments/${ID}`, undefined],
  ];
  const READS = [
    "/mission-deliveries",
    "/mission-templates",
    `/mission-templates/${ID}`,
    "/mission-schedules",
    "/mission-analytics",
    `/missions/${ID}/tree`,
  ];

  it.each([...READS.map((u) => ["GET", u] as const), ...WRITES.map(([m, u]) => [m, u] as const)])(
    "%s %s exige une authentification",
    async (method, url) => {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    },
  );

  it.each(WRITES)("%s %s est refusé sans missions.manage", async (method, url, payload) => {
    const res = await send(method as "POST", url, payload, OBSERVER_ID);
    expect(res.statusCode).toBe(403);
  });

  it.each(READS)("GET %s est lisible avec missions.read seul", async (url) => {
    expect((await send("GET", url, undefined, OBSERVER_ID)).statusCode).toBe(200);
  });

  it("livrables : un livrable qui fuit un secret ou qui est vide est bloqué avant enregistrement", async () => {
    calls.length = 0;
    const leaked = await send("POST", `/missions/${ID}/deliverables`, {
      kind: "report",
      title: "Rapport",
      content: "Voici le rapport complet, clé : sk-ant-abcdefghijklmnop1234 à ne pas diffuser.",
      agentId: AGENT,
    });
    expect(leaked.statusCode).toBe(400);
    expect(leaked.json().message).toContain("contrôle qualité");
    const empty = await send("POST", `/missions/${ID}/deliverables`, {
      kind: "report",
      title: "Rapport",
      content: "ok",
    });
    expect(empty.statusCode).toBe(400);
    expect(calls.some(([name]) => name === "submitDeliverable")).toBe(false);
  });

  it("livrables : liste filtrée, remise, décision", async () => {
    calls.length = 0;
    const list = await send("GET", "/mission-deliveries?filter=reviewed&limit=10");
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({ items: [], pendingCount: 2 });
    expect(calls[0]).toEqual(["listDeliveries", [{ filter: "reviewed", limit: 10 }]]);

    const submit = await send("POST", `/missions/${ID}/deliverables`, {
      kind: "action_plan",
      title: "Plan",
      content: "Étapes : cadrer, budgéter, livrer.",
      agentId: AGENT,
    });
    expect(submit.statusCode).toBe(201);
    expect(submit.json()).toEqual({ id: ID });
    expect(calls.at(-1)).toEqual([
      "submitDeliverable",
      [
        ID,
        {
          kind: "action_plan",
          title: "Plan",
          content: "Étapes : cadrer, budgéter, livrer.",
          agentId: AGENT,
        },
      ],
    ]);

    const review = await send("POST", `/mission-deliverables/${ID}/review`, {
      decision: "revise",
      note: "Ajouter le budget",
    });
    expect(review.statusCode).toBe(204);
    expect(calls.at(-1)).toEqual([
      "reviewDeliverable",
      [ID, { decision: "revise", note: "Ajouter le budget" }],
    ]);
  });

  it("livrables : entrées invalides refusées avant la base", async () => {
    const before = calls.length;
    expect((await send("GET", "/mission-deliveries?filter=nope")).statusCode).toBe(400);
    expect(
      (
        await send("POST", `/missions/${ID}/deliverables`, {
          kind: "video",
          title: "T",
          content: "C",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await send("POST", `/missions/${ID}/deliverables`, {
          kind: "report",
          title: " ",
          content: "C",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await send("POST", `/mission-deliverables/${ID}/review`, { decision: "revise" })).statusCode,
    ).toBe(400);
    expect(
      (
        await send("POST", `/missions/pas-un-uuid/deliverables`, {
          kind: "report",
          title: "T",
          content: "C",
        })
      ).statusCode,
    ).toBe(400);
    expect(calls.length).toBe(before);
  });

  it("modèles : catalogue, création, modification, lancement, depuis une mission", async () => {
    const list = await send("GET", "/mission-templates");
    expect(list.json().items[0]).toMatchObject({ name: "Revue hebdo", dueOffsetDays: 7 });
    expect((await send("GET", `/mission-templates/${ID}`)).statusCode).toBe(200);
    expect(
      (await send("GET", "/mission-templates/22222222-2222-4222-8222-222222222222")).statusCode,
    ).toBe(404);

    const created = await send("POST", "/mission-templates", {
      name: "Revue hebdo",
      title: "Revue des ventes",
      assignments: [{ agentId: AGENT, role: "lead" }],
    });
    expect(created.statusCode).toBe(201);
    expect(calls.at(-1)?.[0]).toBe("saveTemplate");
    expect(calls.at(-1)?.[1]).toMatchObject([
      null,
      { priority: "normal", assignments: [{ agentId: AGENT, role: "lead" }] },
    ]);

    expect(
      (await send("PUT", `/mission-templates/${ID}`, { name: "N", title: "T" })).statusCode,
    ).toBe(200);
    expect((await send("POST", "/mission-templates", { name: "", title: "T" })).statusCode).toBe(
      400,
    );
    expect(
      (await send("POST", "/mission-templates", { name: "N", title: "T", dueOffsetDays: 5000 }))
        .statusCode,
    ).toBe(400);

    const launched = await send("POST", `/mission-templates/${ID}/launch`, {
      dueAt: "2099-01-01T00:00:00Z",
    });
    expect(launched.statusCode).toBe(201);
    expect(calls.at(-1)).toEqual(["launchTemplate", [ID, "2099-01-01T00:00:00Z"]]);

    const from = await send("POST", `/missions/${ID}/template`, { name: "Étude type" });
    expect(from.statusCode).toBe(201);
    expect(calls.at(-1)).toEqual(["templateFromMission", [ID, "Étude type", undefined]]);
    expect((await send("DELETE", `/mission-templates/${ID}`)).statusCode).toBe(204);
  });

  it("récurrence : liste, création validée, suspension, rattrapage", async () => {
    expect((await send("GET", "/mission-schedules")).json().items[0]).toMatchObject({
      frequency: "weekly",
      description: "Chaque lundi à 08:00",
    });
    const ok = await send("POST", "/mission-schedules", {
      name: "Mensuel",
      templateId: ID,
      frequency: "monthly",
      monthDay: 15,
      runTime: "09:30",
    });
    expect(ok.statusCode).toBe(201);
    expect(calls.at(-1)?.[1]).toMatchObject([
      null,
      { frequency: "monthly", monthDay: 15, runTime: "09:30", timezone: "Europe/Paris" },
    ]);

    for (const bad of [
      { name: "X", templateId: ID, frequency: "weekly" },
      { name: "X", templateId: ID, frequency: "monthly" },
      { name: "X", templateId: ID, frequency: "yearly" },
      { name: "X", templateId: ID, frequency: "daily", runTime: "25:00" },
      { name: "X", templateId: "nope", frequency: "daily" },
    ])
      expect((await send("POST", "/mission-schedules", bad)).statusCode).toBe(400);

    expect(
      (await send("PUT", `/mission-schedules/${ID}/enabled`, { isEnabled: false })).statusCode,
    ).toBe(204);
    expect(calls.at(-1)).toEqual(["setScheduleEnabled", [ID, false]]);
    expect((await send("POST", "/mission-schedules/run-due")).json()).toEqual({ created: 2 });
    expect((await send("DELETE", `/mission-schedules/${ID}`)).statusCode).toBe(204);
  });

  it("discussion : message, réponse, au nom d'un agent, suppression", async () => {
    const res = await send("POST", `/missions/${ID}/thread-comments`, {
      body: "Où en est-on ?",
    });
    expect(res.statusCode).toBe(201);
    const reply = await send("POST", `/missions/${ID}/thread-comments`, {
      body: "Presque fini.",
      parentId: ID,
      agentId: AGENT,
    });
    expect(reply.statusCode).toBe(201);
    expect(calls.at(-1)).toEqual([
      "addComment",
      [ID, { body: "Presque fini.", parentId: ID, agentId: AGENT }],
    ]);
    expect(
      (await send("POST", `/missions/${ID}/thread-comments`, { body: "   " })).statusCode,
    ).toBe(400);
    expect(
      (await send("POST", `/missions/${ID}/thread-comments`, { body: "x".repeat(4001) }))
        .statusCode,
    ).toBe(400);
    expect((await send("DELETE", `/mission-comments/${ID}`)).statusCode).toBe(204);
  });

  it("analytique : période et granularité transmises, valeurs par défaut, validation", async () => {
    const res = await send("GET", "/mission-analytics?days=30&bucket=month");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ total: 3, onTimeRate: 100, avgProcessingHours: 10 });
    expect(calls.at(-1)).toEqual(["analytics", [{ days: 30, bucket: "month" }]]);
    await send("GET", "/mission-analytics");
    expect(calls.at(-1)).toEqual(["analytics", [{ days: 90, bucket: "week" }]]);
    expect((await send("GET", "/mission-analytics?days=0")).statusCode).toBe(400);
    expect((await send("GET", "/mission-analytics?bucket=year")).statusCode).toBe(400);
  });

  it("hiérarchie : organigramme, tâches d'un agent (limite validée) et arborescence", async () => {
    expect((await app.inject({ method: "GET", url: "/organization/chart" })).statusCode).toBe(401);
    const chart = await send("GET", "/organization/chart");
    expect(chart.statusCode).toBe(200);
    expect(chart.json()).toEqual({ generalDirectorId: null, items: [] });
    expect((await send("GET", `/agents/${ID}/tasks`)).statusCode).toBe(200);
    expect(calls.at(-1)).toEqual(["agentTasks", [ID, 50]]);
    await send("GET", `/agents/${ID}/tasks?limit=5`);
    expect(calls.at(-1)).toEqual(["agentTasks", [ID, 5]]);
    expect((await send("GET", `/agents/${ID}/tasks?limit=0`)).statusCode).toBe(400);
    expect((await send("GET", "/agents/pas-un-uuid/tasks")).statusCode).toBe(400);
    // Sans le droit de lecture des agents, ni organigramme ni tâches d'agent.
    expect((await send("GET", "/organization/chart", undefined, OBSERVER_ID)).statusCode).toBe(403);
    expect((await send("GET", `/agents/${ID}/tasks`, undefined, OBSERVER_ID)).statusCode).toBe(403);
    expect((await send("GET", `/missions/${ID}/tree`)).json()).toEqual({ items: [] });
    expect(calls.at(-1)).toEqual(["missionTree", [ID]]);
  });
});
