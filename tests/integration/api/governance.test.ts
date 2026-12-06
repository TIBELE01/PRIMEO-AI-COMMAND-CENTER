import { createMemoryToolJournal } from "@primeo/agent-system";
import type {
  AccessStore,
  AgentMemoryStore,
  AgentRuntimeStore,
  GovernanceStore,
  JobStore,
} from "@primeo/integrations/supabase";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-2222-4333-8444-555555555555";
const AGENT = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const iso = "2026-06-01T10:00:00.000Z";

const calls: [string, unknown[]][] = [];
const record =
  <R>(name: string, result: R) =>
  async (...args: unknown[]): Promise<R> => {
    calls.push([name, args]);
    return result;
  };

const approval = {
  id: ID,
  reference: "V-2026-000001",
  kind: "escalation" as const,
  blockerKind: "ambiguous",
  status: "pending" as const,
  title: "Précision requise",
  summary: "s",
  question: "Quelle cible ?",
  options: ["A", "B"],
  agentId: AGENT,
  agentName: "Clara",
  missionId: null,
  missionReference: null,
  capability: "escalation.raise",
  actionTool: null,
  level: 3 as const,
  urgency: "normal" as const,
  recommendation: null,
  recommendedDecision: null,
  recommendationSource: "none" as const,
  requiredApprovals: 1,
  designatedUserId: null,
  designatedUserName: null,
  votes: [],
  executedAt: null,
  executionSummary: null,
  executionError: null,
  proposedAction: {},
  decisionComment: null,
  decidedAt: null,
  createdAt: iso,
};
const budget = {
  monthStart: "2026-06-01",
  budgetUsd: 20,
  spentUsd: 5,
  percent: 25,
  alertPercent: 80,
  hardStop: false,
  warning: false,
  exceeded: false,
};
const costs = {
  budget,
  periodDays: 30,
  totals: {
    calls: 3,
    failedCalls: 0,
    inputTokens: 100,
    outputTokens: 50,
    costUsd: 0.01,
    unpricedCalls: 0,
    avgLatencyMs: 120,
  },
  monthToDateUsd: 5,
  daily: [],
  byModel: [],
  byAgent: [],
  byOperation: [],
  topMissions: [],
  prices: [],
};

const governance = {
  listApprovals: record("listApprovals", { items: [approval], pendingCount: 1 }),
  decideApproval: record("decideApproval", {
    status: "approved",
    missionResumed: false,
    executionQueued: false,
    approvals: 1,
    required: 1,
    remaining: 0,
  }),
  toolLog: record("toolLog", { items: [], limits: [] }),
  saveToolLimit: record("saveToolLimit", undefined),
  missionCoordination: record("missionCoordination", {
    limits: { max_exchanges: 30 },
    team: [],
    total: 0,
    exchanges: [],
  }),
  knowledgeStats: record("knowledgeStats", {
    sources: 2,
    chunks: 9,
    lastIndexedAt: null,
    byType: { mission: 2 },
  }),
  costsOverview: record("costsOverview", costs),
  savePrice: record("savePrice", undefined),
  approvalRules: record("approvalRules", { levels: [], policies: [], approvers: [] }),
  saveApprovalPolicy: record("saveApprovalPolicy", undefined),
  deleteApprovalPolicy: record("deleteApprovalPolicy", undefined),
  auditEvents: record("auditEvents", { total: 0, items: [] }),
  auditIntegrity: record("auditIntegrity", {
    intact: true,
    checked: 12,
    brokenIds: [],
    headHash: "a".repeat(64),
  }),
  recordAuditExport: record("recordAuditExport", undefined),
} as unknown as GovernanceStore;

const journal = createMemoryToolJournal();
const runtime = {
  getGrants: async () => [{ capability: "database.query", authorizationLevel: 1 as const }],
  toolJournal: () => journal,
  queryDataset: async () => [],
  searchKnowledge: record("searchKnowledge", [
    { id: 1, sourceType: "mission", sourceId: ID, title: "Budget", content: "gelé", score: 0.8 },
  ]),
} as unknown as AgentRuntimeStore;
const jobs = { enqueue: record("enqueue", ID) } as unknown as JobStore;
const memory = { add: async () => ({ id: ID }) } as unknown as AgentMemoryStore;

const access = (executive: boolean): AccessStore =>
  ({
    async myPermissions() {
      return executive
        ? [
            "approvals.read",
            "approvals.decide",
            "approvals.configure",
            "audit.read",
            "audit.export",
            "costs.read",
            "agents.read",
            "agents.invoke",
            "jobs.manage",
            "missions.read",
          ]
        : ["agents.read", "missions.read"];
    },
  }) as unknown as AccessStore;

describe("API — validations, outils, mémoire longue durée, coordination, coûts", () => {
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
        createGovernanceStore: () => governance,
        createAgentRuntimeStore: () => runtime,
        createJobStore: () => jobs,
        createAgentMemoryStore: () => memory,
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
  ) =>
    app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${await auth.token(userId)}` },
      ...(payload === undefined ? {} : { payload: payload as never }),
    });

  const PROTECTED: [string, string, unknown?][] = [
    ["GET", "/approvals"],
    ["POST", `/approvals/${ID}/decision`, { decision: "approved" }],
    ["GET", "/approval-rules"],
    ["PUT", "/approval-rules/tasks.create", { requiredApprovals: 2 }],
    ["GET", "/audit/events"],
    ["GET", "/audit/integrity"],
    ["POST", "/audit/exports", { format: "csv", rows: 0, sha256: "c".repeat(64) }],
    ["GET", "/tool-log"],
    ["PUT", "/tool-limits/database.query", { maxPerMinute: 5, maxPerHour: 50, isEnabled: true }],
    ["POST", "/tool-simulations", { agentId: AGENT, tool: "database_query" }],
    ["GET", "/knowledge/search?q=budget"],
    ["GET", "/knowledge/stats"],
    ["POST", "/knowledge/reindex"],
    ["GET", `/missions/${ID}/coordination`],
    ["GET", "/costs"],
    [
      "PUT",
      "/costs/prices",
      { provider: "x", model: "y", inputPerMillion: 1, outputPerMillion: 2 },
    ],
  ];

  it.each(PROTECTED)("%s %s exige une authentification", async (method, url) => {
    expect((await app.inject({ method: method as "GET", url })).statusCode).toBe(401);
  });

  it.each([
    ["GET", "/approvals"],
    ["POST", `/approvals/${ID}/decision`, { decision: "approved" }],
    ["PUT", "/tool-limits/database.query", { maxPerMinute: 5, maxPerHour: 50, isEnabled: true }],
    ["POST", "/tool-simulations", { agentId: AGENT, tool: "database_query" }],
    ["POST", "/knowledge/reindex"],
    ["GET", "/costs"],
    [
      "PUT",
      "/costs/prices",
      { provider: "x", model: "y", inputPerMillion: 1, outputPerMillion: 2 },
    ],
  ] as [string, string, unknown?][])(
    "%s %s est refusé sans le droit correspondant",
    async (method, url, payload) => {
      expect((await send(method as "GET", url, payload, OBSERVER_ID)).statusCode).toBe(403);
    },
  );

  it("liste les validations et transmet le filtre", async () => {
    const res = await send("GET", "/approvals?status=decided&limit=10");
    expect(res.statusCode).toBe(200);
    expect(res.json().pendingCount).toBe(1);
    expect(calls.findLast(([n]) => n === "listApprovals")?.[1][0]).toMatchObject({
      status: "decided",
      limit: 10,
    });
  });

  it("décision : valeurs contrôlées, commentaire transmis", async () => {
    expect(
      (await send("POST", `/approvals/${ID}/decision`, { decision: "peut-etre" })).statusCode,
    ).toBe(400);
    const res = await send("POST", `/approvals/${ID}/decision`, {
      decision: "approved",
      comment: "Cible A.",
    });
    expect(res.statusCode).toBe(200);
    expect(calls.findLast(([n]) => n === "decideApproval")?.[1]).toEqual([
      ID,
      { decision: "approved", comment: "Cible A." },
    ]);
  });

  it("P64 — règles de validation : lecture, enregistrement validé, suppression", async () => {
    expect((await send("GET", "/approval-rules")).statusCode).toBe(200);
    const bad = await send("PUT", "/approval-rules/tasks.create", { requiredApprovals: 4 });
    expect(bad.statusCode).toBe(400);
    const ok = await send("PUT", "/approval-rules/tasks.create", {
      requiredApprovals: 2,
      designatedUserId: EXECUTIVE_ID,
      note: "Double validation",
    });
    expect(ok.statusCode).toBe(200);
    expect(calls.findLast(([n]) => n === "saveApprovalPolicy")?.[1]).toEqual([
      "tasks.create",
      { requiredApprovals: 2, designatedUserId: EXECUTIVE_ID, note: "Double validation" },
    ]);
    expect((await send("DELETE", "/approval-rules/tasks.create")).statusCode).toBe(200);
    expect(
      (await send("PUT", "/approval-rules/tasks.create", { requiredApprovals: 2 }, OBSERVER_ID))
        .statusCode,
    ).toBe(403);
  });

  it("P65 — audit : filtres stricts validés, intégrité, export tracé", async () => {
    const query = `from=2026-06-01T00:00:00.000Z&decision=refused&level=3&agentId=${AGENT}&action=approval.decided&q=budget&limit=20`;
    expect((await send("GET", `/audit/events?${query}`)).statusCode).toBe(200);
    expect(calls.findLast(([n]) => n === "auditEvents")?.[1][0]).toMatchObject({
      decision: "refused",
      level: 3,
      agentId: AGENT,
      action: "approval.decided",
      q: "budget",
      limit: 20,
      offset: 0,
    });
    for (const bad of [
      "decision=peut-etre",
      "level=9",
      "agentId=pas-un-uuid",
      "action=DROP%20TABLE",
      "from=hier",
      "limit=501",
      `q=${"x".repeat(101)}`,
    ]) {
      expect((await send("GET", `/audit/events?${bad}`)).statusCode, bad).toBe(400);
    }
    const integrity = await send("GET", "/audit/integrity");
    expect(integrity.json()).toMatchObject({ intact: true, checked: 12 });

    const sha = "b".repeat(64);
    expect(
      (
        await send("POST", "/audit/exports", {
          format: "csv",
          filters: { decision: "refused" },
          rows: 3,
          sha256: sha,
        })
      ).statusCode,
    ).toBe(200);
    expect(calls.findLast(([n]) => n === "recordAuditExport")?.[1][0]).toMatchObject({
      format: "csv",
      rows: 3,
      sha256: sha,
      truncated: false,
    });
    expect(
      (await send("POST", "/audit/exports", { format: "csv", rows: 1, sha256: "court" }))
        .statusCode,
    ).toBe(400);
    // Sans les droits : ni lecture ni export.
    expect((await send("GET", "/audit/events", undefined, OBSERVER_ID)).statusCode).toBe(403);
    expect(
      (await send("POST", "/audit/exports", { format: "json", rows: 0, sha256: sha }, OBSERVER_ID))
        .statusCode,
    ).toBe(403);
  });

  it("limite d'outil : capacité inconnue → 404, minute > heure → 400, valide → 200", async () => {
    const body = { maxPerMinute: 5, maxPerHour: 50, isEnabled: true };
    expect((await send("PUT", "/tool-limits/inconnue.x", body)).statusCode).toBe(404);
    expect(
      (await send("PUT", "/tool-limits/database.query", { ...body, maxPerMinute: 90 })).statusCode,
    ).toBe(400);
    expect((await send("PUT", "/tool-limits/database.query", body)).statusCode).toBe(200);
    expect(calls.findLast(([n]) => n === "saveToolLimit")?.[1]).toEqual(["database.query", body]);
  });

  it("simulation : passe par le registre, journalisée en dry_run, sans exécution réelle", async () => {
    const res = await send("POST", "/tool-simulations", {
      agentId: AGENT,
      tool: "database_query",
      arguments: { dataset: "missions" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "simulated", tool: "database_query" });
    expect(journal.rows.at(-1)).toMatchObject({ mode: "dry_run", status: "simulated" });
  });

  it("simulation d'un outil non accordé : refusée et tracée", async () => {
    const res = await send("POST", "/tool-simulations", {
      agentId: AGENT,
      tool: "create_task",
      arguments: { title: "x" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("denied");
  });

  it("recherche de mémoire : exige au moins 2 caractères, vectorise la requête", async () => {
    expect((await send("GET", "/knowledge/search?q=a")).statusCode).toBe(400);
    const res = await send("GET", "/knowledge/search?q=budget%20gel%C3%A9");
    expect(res.statusCode).toBe(200);
    expect(res.json().items[0].title).toBe("Budget");
    const input = calls.findLast(([n]) => n === "searchKnowledge")?.[1][0] as {
      query: string;
      embedding: string;
    };
    expect(input.query).toBe("budget gelé");
    expect(input.embedding.startsWith("[")).toBe(true);
    expect(input.embedding.split(",")).toHaveLength(384);
  });

  it("état de l'index : indique le modèle de vectorisation", async () => {
    expect((await send("GET", "/knowledge/stats")).json()).toMatchObject({
      sources: 2,
      embedder: "hashing-fr-384",
    });
  });

  it("réindexation : met un traitement knowledge_index en file (202)", async () => {
    const res = await send("POST", "/knowledge/reindex");
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ jobId: ID });
    expect(calls.findLast(([n]) => n === "enqueue")?.[1][0]).toMatchObject({
      kind: "knowledge_index",
    });
  });

  it("coordination d'une mission, identifiant contrôlé", async () => {
    expect((await send("GET", `/missions/${ID}/coordination`)).statusCode).toBe(200);
    expect((await send("GET", "/missions/pas-un-uuid/coordination")).statusCode).toBe(400);
  });

  it("coûts : période bornée, tarif validé", async () => {
    expect((await send("GET", "/costs?days=7")).json().budget.budgetUsd).toBe(20);
    expect((await send("GET", "/costs?days=9999")).statusCode).toBe(400);
    expect(
      (
        await send("PUT", "/costs/prices", {
          provider: "deepseek",
          model: "m",
          inputPerMillion: -1,
          outputPerMillion: 2,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await send("PUT", "/costs/prices", {
          provider: "deepseek",
          model: "m",
          inputPerMillion: 0.3,
          outputPerMillion: 1.2,
        })
      ).statusCode,
    ).toBe(200);
  });
});
