import type { AccessStore, JobStore, ToolMatrixStore } from "@primeo/integrations/supabase";
import type { JobDetail, JobList, ToolMatrix } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-2222-4333-8444-555555555555";
const AGENT = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const iso = "2026-06-01T10:00:00.000Z";

const job = {
  id: ID,
  kind: "orchestrate" as const,
  status: "running" as const,
  priority: 5,
  title: "Faire avancer",
  attempts: 1,
  maxAttempts: 3,
  runAt: iso,
  error: null,
  result: null,
  payload: {},
  lockedBy: "w",
  heartbeatAt: iso,
  startedAt: iso,
  finishedAt: null,
  agentId: null,
  agentName: null,
  missionId: null,
  scheduledTaskId: null,
  createdAt: iso,
};
const list: JobList = {
  items: [job],
  counts: { queued: 1, running: 1, succeeded: 2, failed: 0, cancelled: 0 },
  engineAlive: true,
};
const detail: JobDetail = {
  job,
  logs: [{ id: 1, at: iso, level: "info", step: "demarrage", message: "ok", data: {} }],
};
const policy = {
  kind: "orchestrate" as const,
  title: "Orchestration",
  description: null,
  isEnabled: true,
  retryEnabled: true,
  maxAttempts: 3,
  backoffSeconds: 30,
  backoffFactor: 2,
  maxBackoffSeconds: 600,
  timeoutSeconds: 300,
  heartbeatTimeoutSeconds: 90,
  notifyOnFailure: true,
};
const task = {
  id: ID,
  name: "Rapport",
  kind: "periodic_report" as const,
  payload: { period: "weekly" },
  frequency: "weekly" as const,
  intervalMinutes: null,
  weekday: 1,
  monthDay: null,
  runTime: "08:00",
  timezone: "Europe/Paris",
  isEnabled: true,
  nextRunAt: iso,
  lastRunAt: null,
  lastStatus: null,
  lastJobId: null,
  consecutiveFailures: 0,
  createdAt: iso,
};

const calls: [string, unknown[]][] = [];
const record =
  <R>(name: string, result: R) =>
  async (...args: unknown[]): Promise<R> => {
    calls.push([name, args]);
    return result;
  };
const jobs = {
  list: record("list", list),
  get: async (id: string) => (id === ID ? detail : null),
  enqueue: record("enqueue", ID),
  cancel: record("cancel", undefined),
  retry: record("retry", undefined),
  listPolicies: record("listPolicies", [policy]),
  getPolicy: record("getPolicy", policy),
  savePolicy: record("savePolicy", undefined),
  listTasks: record("listTasks", [task]),
  saveTask: record("saveTask", ID),
  setTaskEnabled: record("setTaskEnabled", undefined),
  deleteTask: record("deleteTask", undefined),
  runTaskNow: record("runTaskNow", ID),
  runtimeOverview: record("runtimeOverview", []),
  engineAlive: record("engineAlive", true),
  consistency: record("consistency", { checkedAt: iso, count: 0, findings: [] }),
} as unknown as JobStore;

const matrix: ToolMatrix = {
  tools: [
    {
      capability: "database.query",
      name: "database_query",
      title: "Lire",
      description: "d",
      effect: "read",
    },
  ],
  agents: [
    {
      agentId: AGENT,
      name: "Clara",
      title: "Directrice",
      departmentName: null,
      autonomyLevel: 2,
      cells: { "database.query": { granted: true, level: 1, expiresAt: null, constraints: {} } },
    },
  ],
};
const matrixStore = {
  matrix: record("matrix", matrix),
  setAccess: async (_a: string, capability: string) => {
    calls.push(["setAccess", [capability]]);
    return true;
  },
  setConstraints: async (agentId: string, capability: string, constraints: unknown) => {
    calls.push(["setConstraints", [agentId, capability, constraints]]);
    return capability === "database.query";
  },
} as unknown as ToolMatrixStore;

const access = (executive: boolean): AccessStore =>
  ({
    async myPermissions() {
      return executive
        ? ["jobs.read", "jobs.manage", "agents.read", "agents.manage"]
        : ["jobs.read", "agents.read"];
    },
  }) as unknown as AccessStore;

describe("API — file de traitement, planificateur, surveillance, périmètre d'outils", () => {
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
        createAccessStore: (token) => access(decodeJwt(token).sub === EXECUTIVE_ID),
        createJobStore: () => jobs,
        createToolMatrixStore: () => matrixStore,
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
      headers: { authorization: `Bearer ${await auth.token(userId)}` },
      ...(payload === undefined ? {} : { payload: payload as never }),
    });

  const WRITES: [string, string, unknown][] = [
    ["POST", "/jobs", { kind: "consistency_check", title: "Contrôle" }],
    ["POST", "/orchestration/requests", { type: "message", message: "Bonjour" }],
    ["POST", `/jobs/${ID}/cancel`, undefined],
    ["POST", `/jobs/${ID}/retry`, undefined],
    ["PUT", "/job-policies/orchestrate", { maxAttempts: 4 }],
    ["POST", "/scheduled-tasks", { name: "N", kind: "consistency_check", frequency: "daily" }],
    ["PUT", `/scheduled-tasks/${ID}`, { name: "N", kind: "consistency_check", frequency: "daily" }],
    ["POST", `/scheduled-tasks/${ID}/enabled`, { enabled: false }],
    ["POST", `/scheduled-tasks/${ID}/run`, undefined],
    ["DELETE", `/scheduled-tasks/${ID}`, undefined],
    ["PUT", `/tool-matrix/${AGENT}/database.query/access`, { granted: false }],
    ["PUT", `/tool-matrix/${AGENT}/database.query/constraints`, { datasets: ["missions"] }],
  ];
  const READS = [
    "/jobs",
    `/jobs/${ID}`,
    "/job-policies",
    "/scheduled-tasks",
    "/agent-runtime",
    "/consistency",
    "/tool-matrix",
  ];

  it.each([...READS.map((u) => ["GET", u] as const), ...WRITES.map(([m, u]) => [m, u] as const)])(
    "%s %s exige une authentification",
    async (method, url) => {
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    },
  );

  it.each(WRITES)("%s %s est refusé sans le droit de gestion", async (method, url, payload) => {
    expect((await send(method as "POST", url, payload, OBSERVER_ID)).statusCode).toBe(403);
  });

  it("lectures avec jobs.read / agents.read seuls", async () => {
    for (const url of READS)
      expect((await send("GET", url, undefined, OBSERVER_ID)).statusCode).toBe(200);
  });

  it("la file indique statut, compteurs et état du moteur", async () => {
    const body = (await send("GET", "/jobs?status=running&limit=10")).json();
    expect(body.counts.queued).toBe(1);
    expect(body.engineAlive).toBe(true);
    expect(calls.findLast(([name]) => name === "list")?.[1][0]).toMatchObject({
      status: "running",
      limit: 10,
    });
  });

  it("détail : journal inclus ; inconnu → 404", async () => {
    expect((await send("GET", `/jobs/${ID}`)).json().logs).toHaveLength(1);
    expect((await send("GET", "/jobs/99999999-2222-4333-8444-555555555555")).statusCode).toBe(404);
  });

  it("une demande d'orchestration retourne tout de suite 202 et met un traitement en file", async () => {
    const res = await send("POST", "/orchestration/requests", { type: "mission", missionId: ID });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ id: ID });
    const enqueued = calls.findLast(([name]) => name === "enqueue")?.[1][0] as Record<
      string,
      unknown
    >;
    expect(enqueued).toMatchObject({
      kind: "orchestrate",
      missionId: ID,
      payload: { request: { type: "mission", missionId: ID } },
    });
  });

  it("demande invalide → 400", async () => {
    expect(
      (await send("POST", "/orchestration/requests", { type: "event", event: "inconnu" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send("POST", "/orchestration/requests", { type: "message", message: "" })).statusCode,
    ).toBe(400);
  });

  it("tâche planifiée : cohérence de la fréquence vérifiée", async () => {
    expect(
      (
        await send("POST", "/scheduled-tasks", {
          name: "N",
          kind: "consistency_check",
          frequency: "weekly",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await send("POST", "/scheduled-tasks", {
          name: "N",
          kind: "periodic_report",
          frequency: "interval",
          intervalMinutes: 60,
        })
      ).statusCode,
    ).toBe(201);
    expect((await send("POST", `/scheduled-tasks/${ID}/run`)).statusCode).toBe(202);
  });

  it("politique de relance : valeurs bornées", async () => {
    expect((await send("PUT", "/job-policies/orchestrate", { maxAttempts: 99 })).statusCode).toBe(
      400,
    );
    expect((await send("PUT", "/job-policies/orchestrate", { maxAttempts: 5 })).statusCode).toBe(
      200,
    );
    expect((await send("PUT", "/job-policies/inconnu", { maxAttempts: 5 })).statusCode).toBe(400);
  });

  it("périmètre d'outils : matrice, outil inconnu, contraintes strictes, outil non accordé", async () => {
    expect(
      (await send("GET", "/tool-matrix")).json().agents[0].cells["database.query"].granted,
    ).toBe(true);
    expect(
      (await send("PUT", `/tool-matrix/${AGENT}/nope.tool/access`, { granted: true })).statusCode,
    ).toBe(404);
    expect(
      (await send("PUT", `/tool-matrix/${AGENT}/database.query/constraints`, { inconnu: 1 }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await send("PUT", `/tool-matrix/${AGENT}/database.query/constraints`, {
          datasets: ["missions"],
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (await send("PUT", `/tool-matrix/${AGENT}/files.read/constraints`, { maxCallsPerRun: 2 }))
        .statusCode,
    ).toBe(409);
  });
});
