import {
  DatabaseError,
  type AccessStore,
  type AgentStore,
  type MissionStore,
} from "@primeo/integrations/supabase";
import {
  allowedMissionTransitions,
  type AgentSummary,
  type Mission,
  type MissionStatus,
} from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const FINANCE_ID = "11111111-1111-4111-8111-111111111111";
const MARKETING_ID = "22222222-2222-4222-8222-222222222222";
const UNKNOWN_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const agent = (id: string, title: string, department: string, resp: string[]): AgentSummary =>
  ({
    id,
    slug: title.toLowerCase().replaceAll(" ", "-"),
    kind: "director",
    status: "active",
    displayName: title,
    title,
    personality: null,
    responsibilities: resp,
    departmentId: id,
    departmentName: department,
  }) as unknown as AgentSummary;

const agents = [
  agent(FINANCE_ID, "Directeur financier", "Finance", ["Pilotage du budget", "Trésorerie"]),
  agent(MARKETING_ID, "Directrice marketing", "Marketing", ["Campagnes", "Image de marque"]),
];

/** Magasin en mémoire qui applique les mêmes règles de cycle de vie que les fonctions SQL. */
function memoryStore(): MissionStore {
  const missions = new Map<string, Mission>();
  let counter = 0;
  const now = () => new Date().toISOString();
  const refuse = (message: string, code = "55000"): never => {
    throw new DatabaseError({ message, code });
  };
  const log = (
    m: Mission,
    type: string,
    from: MissionStatus | null,
    to: MissionStatus | null,
    note: string | null,
  ) =>
    m.events.unshift({
      id: m.events.length + 1,
      type,
      fromStatus: from,
      toStatus: to,
      progress: null,
      note,
      actorType: "user",
      actorName: "Président Primeo",
      createdAt: now(),
    });
  const must = (id: string) => missions.get(id) ?? refuse("Mission introuvable.", "P0002");
  const sync = (m: Mission) => {
    m.allowedTransitions = allowedMissionTransitions(m.status);
    m.updatedAt = now();
  };

  const store: MissionStore = {
    async list(query) {
      let items = [...missions.values()];
      if (query.status) items = items.filter((m) => m.status === query.status);
      if (query.priority) items = items.filter((m) => m.priority === query.priority);
      if (query.agentId)
        items = items.filter((m) => m.assignees.some((a) => a.agentId === query.agentId));
      if (query.q)
        items = items.filter((m) => m.title.toLowerCase().includes(query.q!.toLowerCase()));
      return {
        items: items.slice(query.offset, query.offset + query.limit),
        total: items.length,
        counts: await store.counts(),
      };
    },
    async counts() {
      const byStatus: Record<string, number> = {};
      for (const m of missions.values()) byStatus[m.status] = (byStatus[m.status] ?? 0) + 1;
      return { total: missions.size, byStatus, overdue: 0 };
    },
    async get(id) {
      return missions.get(id) ?? null;
    },
    async create(input) {
      const id = `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
      const assignees = input.assignments.map((a, index) => {
        const found =
          agents.find((x) => x.id === a.agentId) ??
          refuse("Un des agents est introuvable ou inactif.", "P0002");
        return {
          agentId: found.id,
          displayName: found.displayName,
          title: found.title,
          role: index === 0 ? ("lead" as const) : a.role,
        };
      });
      const mission: Mission = {
        id,
        reference: `MIS-${counter}`,
        title: input.title,
        status: assignees.length > 0 ? "pending" : "draft",
        priority: input.priority,
        progress: 0,
        level: null,
        parentMissionId: null,
        dueAt: input.dueAt ?? null,
        createdAt: now(),
        updatedAt: now(),
        assignees,
        description: input.description ?? null,
        objective: input.objective ?? null,
        deliverable: input.deliverable ?? null,
        resultSummary: null,
        metadata: {},
        startedAt: null,
        submittedAt: null,
        validatedAt: null,
        validatedByName: null,
        completedAt: null,
        createdByName: "Président Primeo",
        allowedTransitions: [],
        events: [],
        reports: [],
        files: [],
        conversations: [],
        deliverables: [],
        comments: [],
      };
      sync(mission);
      log(mission, "created", null, "draft", "Mission créée.");
      missions.set(id, mission);
      return id;
    },
    async update(id, patch) {
      const m = must(id);
      if (["completed", "failed", "cancelled"].includes(m.status))
        refuse("Cette mission est terminée.");
      Object.assign(
        m,
        Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
      );
      log(m, "updated", m.status, m.status, "Modifié.");
      sync(m);
    },
    async setAssignments(id, assignments) {
      const m = must(id);
      m.assignees = assignments.map((a, index) => {
        const found =
          agents.find((x) => x.id === a.agentId) ??
          refuse("Un des agents est introuvable ou inactif.", "P0002");
        return {
          agentId: found.id,
          displayName: found.displayName,
          title: found.title,
          role: index === 0 ? ("lead" as const) : a.role,
        };
      });
      log(m, "assigned", null, null, "Assignation modifiée.");
      sync(m);
    },
    async changeStatus(id, change) {
      const m = must(id);
      if (!allowedMissionTransitions(m.status).includes(change.to))
        refuse(`Transition impossible : ${m.status} → ${change.to}.`);
      if (["blocked", "failed", "cancelled"].includes(change.to) && !change.note)
        refuse("Indiquez le motif.");
      if (change.to === "awaiting_approval" && !change.resultSummary && !m.resultSummary)
        refuse("Décrivez le livrable remis pour soumettre la mission.");
      if (change.to === "pending" && m.assignees.length === 0)
        refuse("Assignez au moins un directeur avant de lancer la mission.");
      const from = m.status;
      m.status = change.to;
      if (change.resultSummary) m.resultSummary = change.resultSummary;
      if (change.to === "completed") m.progress = 100;
      log(m, "status_changed", from, change.to, change.note ?? null);
      sync(m);
    },
    async comment(id, note) {
      log(must(id), "comment", null, null, note);
    },
    async remove(id) {
      const m = must(id);
      if (!["draft", "cancelled"].includes(m.status))
        refuse("Seule une mission en brouillon ou annulée peut être supprimée.");
      missions.delete(id);
    },
  };
  return store;
}

const access = (executive: boolean): AccessStore =>
  ({
    async myPermissions() {
      return executive ? ["missions.read", "missions.manage", "agents.read"] : ["missions.read"];
    },
  }) as unknown as AccessStore;

describe("API — missions", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const store = memoryStore();
  const as = async (userId: string) => ({ authorization: `Bearer ${await auth.token(userId)}` });
  const pdg = () => as(EXECUTIVE_ID);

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
        createMissionStore: () => store,
        createAgentStore: () => ({ list: async () => agents }) as unknown as AgentStore,
      },
    );
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  const post = async (url: string, payload: unknown, headers?: Record<string, string>) =>
    app.inject({
      method: "POST",
      url,
      headers: headers ?? (await pdg()),
      payload: payload as never,
    });

  it.each([
    ["GET", "/missions"],
    ["GET", "/missions/counts"],
    ["POST", "/missions"],
    ["POST", "/missions/suggest-agents"],
    ["GET", `/missions/${UNKNOWN_ID}`],
    ["DELETE", `/missions/${UNKNOWN_ID}`],
  ] as const)("%s %s exige une authentification", async (method, url) => {
    expect((await app.inject({ method, url })).statusCode).toBe(401);
  });

  it("autorise la lecture sans missions.manage mais refuse l'écriture", async () => {
    const headers = await as(OBSERVER_ID);
    expect((await app.inject({ method: "GET", url: "/missions", headers })).statusCode).toBe(200);
    expect((await post("/missions", { title: "Interdit" }, headers)).statusCode).toBe(403);
    expect((await post("/missions/suggest-agents", { title: "x" }, headers)).statusCode).toBe(403);
  });

  it("valide la création", async () => {
    expect((await post("/missions", { title: "   " })).statusCode).toBe(400);
    expect((await post("/missions", { title: "Ok", priority: "urgente" })).statusCode).toBe(400);
    expect(
      (await post("/missions", { title: "Ok", assignments: [{ agentId: "pas-un-uuid" }] }))
        .statusCode,
    ).toBe(400);
  });

  it("crée un brouillon, puis une mission assignée, et les liste avec décompte et filtres", async () => {
    const draft = await post("/missions", { title: "Cadrer le plan produit", priority: "high" });
    expect(draft.statusCode).toBe(201);
    expect(draft.json()).toMatchObject({
      status: "draft",
      priority: "high",
      allowedTransitions: ["pending", "cancelled"],
    });

    const assigned = await post("/missions", {
      title: "Budget 2027",
      assignments: [{ agentId: FINANCE_ID, role: "lead" }],
    });
    expect(assigned.json()).toMatchObject({ status: "pending", assignees: [{ role: "lead" }] });

    const list = await app.inject({
      method: "GET",
      url: "/missions?priority=high",
      headers: await pdg(),
    });
    expect(list.json()).toMatchObject({
      total: 1,
      counts: { total: 2, byStatus: { draft: 1, pending: 1 } },
    });
    const byAgent = await app.inject({
      method: "GET",
      url: `/missions?agentId=${FINANCE_ID}`,
      headers: await pdg(),
    });
    expect(byAgent.json().items).toHaveLength(1);
    expect(
      (await app.inject({ method: "GET", url: "/missions?sort=nimporte", headers: await pdg() }))
        .statusCode,
    ).toBe(400);
  });

  it("déroule tout le cycle de vie et journalise chaque étape", async () => {
    const created = (
      await post("/missions", { title: "Cycle complet", assignments: [{ agentId: MARKETING_ID }] })
    ).json();
    const step = (to: string, extra: object = {}) =>
      post(`/missions/${created.id}/status`, { to, ...extra });

    expect((await step("in_progress")).json().status).toBe("in_progress");
    expect((await step("awaiting_approval")).statusCode).toBe(409); // livrable exigé
    expect(
      (await step("awaiting_approval", { resultSummary: "Plan de campagne v1" })).json().status,
    ).toBe("awaiting_approval");
    expect((await step("completed")).statusCode).toBe(409); // transition interdite
    expect((await step("validated")).json().status).toBe("validated");
    const closed = await step("completed");
    expect(closed.json()).toMatchObject({
      status: "completed",
      progress: 100,
      allowedTransitions: [],
    });
    expect(
      closed
        .json()
        .events.map((e: { toStatus: string | null }) => e.toStatus)
        .filter(Boolean),
    ).toEqual(["completed", "validated", "awaiting_approval", "in_progress", "draft"]);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/missions/${created.id}`,
          headers: await pdg(),
          payload: { title: "Trop tard" },
        })
      ).statusCode,
    ).toBe(409);
  });

  it("exige un motif pour bloquer ou annuler", async () => {
    const created = (await post("/missions", { title: "À annuler" })).json();
    expect((await post(`/missions/${created.id}/status`, { to: "cancelled" })).statusCode).toBe(
      409,
    );
    expect(
      (
        await post(`/missions/${created.id}/status`, { to: "cancelled", note: "Changement de cap" })
      ).json().status,
    ).toBe("cancelled");
  });

  it("modifie, réassigne, commente, puis supprime (brouillon ou annulée seulement)", async () => {
    const created = (await post("/missions", { title: "Évolutive" })).json();
    const patched = await app.inject({
      method: "PATCH",
      url: `/missions/${created.id}`,
      headers: await pdg(),
      payload: { objective: "Gagner 10 % de marge", progress: 30 },
    });
    expect(patched.json()).toMatchObject({ objective: "Gagner 10 % de marge", progress: 30 });
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/missions/${created.id}`,
          headers: await pdg(),
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/missions/${created.id}`,
          headers: await pdg(),
          payload: { progress: 100 },
        })
      ).statusCode,
    ).toBe(400);

    const reassigned = await app.inject({
      method: "PUT",
      url: `/missions/${created.id}/assignments`,
      headers: await pdg(),
      payload: {
        assignments: [
          { agentId: FINANCE_ID, role: "lead" },
          { agentId: MARKETING_ID, role: "reviewer" },
        ],
      },
    });
    expect(reassigned.json().assignees).toHaveLength(2);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/missions/${created.id}/assignments`,
          headers: await pdg(),
          payload: { assignments: [{ agentId: UNKNOWN_ID }] },
        })
      ).statusCode,
    ).toBe(404);

    const commented = await post(`/missions/${created.id}/comments`, { note: "À suivre de près." });
    expect(commented.json().events[0]).toMatchObject({
      type: "comment",
      note: "À suivre de près.",
    });
    expect((await post(`/missions/${created.id}/comments`, { note: "  " })).statusCode).toBe(400);

    await post(`/missions/${created.id}/status`, { to: "pending" });
    expect(
      (await app.inject({ method: "DELETE", url: `/missions/${created.id}`, headers: await pdg() }))
        .statusCode,
    ).toBe(409);
    await post(`/missions/${created.id}/status`, { to: "cancelled", note: "Abandon" });
    expect(
      (await app.inject({ method: "DELETE", url: `/missions/${created.id}`, headers: await pdg() }))
        .statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: "GET", url: `/missions/${created.id}`, headers: await pdg() }))
        .statusCode,
    ).toBe(404);
  });

  it("suggère les directeurs les plus pertinents, avec leurs raisons", async () => {
    const response = await post("/missions/suggest-agents", {
      title: "Réduire les coûts et préparer le budget annuel",
    });
    expect(response.statusCode).toBe(200);
    const [first] = response.json().items;
    expect(first).toMatchObject({ agentId: FINANCE_ID, suggestedRole: "lead", score: 100 });
    expect(first.reasons.length).toBeGreaterThan(0);
    expect((await post("/missions/suggest-agents", { title: "" })).json().items).toEqual([]);
  });
});
