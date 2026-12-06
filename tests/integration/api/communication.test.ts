import { AIEngine, type AIProvider, type GenerateRequest } from "@primeo/ai-engine";
import type {
  AccessStore,
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
  ConversationStore,
} from "@primeo/integrations/supabase";
import type { Agent, ConversationSummary, StreamEvent } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { fakeRuntime, makeAgent } from "../../agents/runtime-fakes";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const FINANCE = makeAgent();
const SALES = makeAgent({
  id: "99999999-9999-4999-8999-999999999999",
  slug: "directeur-commercial",
  displayName: "Directeur commercial IA",
  title: "Directeur commercial",
  departmentName: "Direction commerciale",
});
const ROOM_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEETING_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSION_ROOM_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ARCHIVED_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MISSION_ID = "22222222-2222-4222-8222-222222222222";

const participantOf = (agent: Agent) => ({
  agentId: agent.id,
  slug: agent.slug,
  displayName: agent.displayName,
  title: agent.title,
  departmentName: agent.departmentName,
  active: true,
});

const summary = (
  id: string,
  kind: ConversationSummary["kind"],
  extra: Partial<ConversationSummary> = {},
): ConversationSummary => ({
  id,
  kind,
  title: "Provisoire",
  titleSource: "fallback",
  status: "open",
  missionId: null,
  lastMessageAt: null,
  createdAt: "2027-01-01T00:00:00.000Z",
  archivedAt: null,
  pinnedAt: null,
  folderId: null,
  participants: [participantOf(FINANCE), participantOf(SALES)],
  ...extra,
});

/** Lit un flux SSE complet en événements typés. */
const readEvents = (payload: string): StreamEvent[] =>
  payload
    .split("\n\n")
    .map((block) => block.split("\n").find((line) => line.startsWith("data: ")))
    .filter((line): line is string => line !== undefined)
    .map((line) => JSON.parse(line.slice(6)) as StreamEvent);

describe("API — communication (streaming, historique, salles, missions)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const env = parseApiEnv({
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  });
  const as = async (userId: string) => ({ authorization: `Bearer ${await auth.token(userId)}` });
  const pdg = () => as(EXECUTIVE_ID);

  const rt = fakeRuntime({ agents: [FINANCE, SALES] });
  const requests: GenerateRequest[] = [];
  const updates: unknown[] = [];
  const participantUpdates: unknown[] = [];
  const createdRooms: unknown[] = [];
  const teamMissions: unknown[] = [];
  /** Directeurs qui répondent « PASS » en réunion. */
  const passing = new Set<string>();

  const provider: AIProvider = {
    id: "anthropic",
    async generate(request) {
      requests.push(request);
      const system = request.system ?? "";
      let text: string;
      if (system.includes("génères des titres")) text = "Budget et ventes du trimestre";
      else if (system.includes("Tu es Directeur commercial IA")) {
        text = passing.has("sales") ? "PASS" : "Le carnet de commandes est solide.";
      } else {
        text = passing.has("finance") ? "PASS" : "La trésorerie est saine.";
      }
      request.onTextDelta?.(text);
      return {
        provider: "anthropic",
        model: request.model,
        text,
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 120, outputTokens: 30, cachedInputTokens: 0 },
        latencyMs: 4,
        message: { role: "assistant", content: text },
        servedByFallbackModel: false,
        warnings: [],
      };
    },
  };

  const conversationStore = {
    async list(query: unknown) {
      updates.push({ list: query });
      return { items: [summary(ROOM_ID, "direct")], nextBefore: null };
    },
    async search(query: unknown) {
      updates.push({ search: query });
      return [
        {
          conversationId: ROOM_ID,
          title: "Budget",
          kind: "direct" as const,
          status: "open" as const,
          lastMessageAt: null,
          messageId: null,
          snippet: "la <<trésorerie>> est saine",
        },
      ];
    },
    async get(id: string) {
      const known: Record<string, ConversationSummary> = {
        [ROOM_ID]: summary(ROOM_ID, "direct"),
        [MEETING_ID]: summary(MEETING_ID, "meeting"),
        [MISSION_ROOM_ID]: summary(MISSION_ROOM_ID, "mission", { missionId: MISSION_ID }),
        [ARCHIVED_ID]: summary(ARCHIVED_ID, "group", {
          status: "archived",
          archivedAt: "2027-01-02T00:00:00.000Z",
        }),
      };
      const conversation = known[id];
      return conversation
        ? {
            conversation,
            messages: [],
            missionReference: conversation.missionId ? "M-2027-000001" : null,
          }
        : null;
    },
    async summary(id: string) {
      return summary(id, "group");
    },
    async update(id: string, change: unknown) {
      updates.push({ update: { id, change } });
    },
    async createRoom(input: unknown) {
      createdRooms.push(input);
      return ROOM_ID;
    },
    async setParticipants(id: string, agentIds: string[]) {
      participantUpdates.push({ id, agentIds });
    },
    async missionLead() {
      return SALES.id;
    },
    async createTeamMission(input: unknown) {
      teamMissions.push(input);
      return { missionId: MISSION_ID, reference: "M-2027-000001", conversationId: MISSION_ROOM_ID };
    },
  } as unknown as ConversationStore;

  const agentStore = {
    get: async (id: string) => [FINANCE, SALES].find((agent) => agent.id === id) ?? null,
    listTools: async () => [],
  } as unknown as AgentStore;

  const runtimeStore = {
    ...rt.runtime,
    getGrants: async () => [{ capability: "agents.consult", authorizationLevel: 1 as const }],
    safeguardCheck: async () => ({ allowed: true }),
    outputRules: async () => [],
    recordOutputValidation: async () => undefined,
    reportQuotaViolation: async () => undefined,
  } as unknown as AgentRuntimeStore;

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await buildApp(env, {
      verifyAccessToken: auth.verifyAccessToken,
      loadUserProfile: auth.loadUserProfile,
      createAccessStore: (token: string) =>
        ({
          async myPermissions() {
            return decodeJwt(token).sub === EXECUTIVE_ID
              ? ["agents.read", "agents.manage", "agents.invoke"]
              : ["agents.read"];
          },
        }) as unknown as AccessStore,
      createAgentStore: () => agentStore,
      createAgentMemoryStore: () =>
        ({
          listLive: async () => [],
          add: async () => ({ id: "x" }),
        }) as unknown as AgentMemoryStore,
      createAgentRuntimeStore: () => runtimeStore,
      createConversationStore: () => conversationStore,
      aiEngine: new AIEngine().register(provider),
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  const stream = async (url: string, payload: unknown) => {
    const response = await app.inject({
      method: "POST",
      url,
      headers: await pdg(),
      payload: payload as object,
    });
    return { response, events: readEvents(response.payload) };
  };
  const of = <T extends StreamEvent["type"]>(events: StreamEvent[], type: T) =>
    events.filter((event): event is Extract<StreamEvent, { type: T }> => event.type === type);

  it("exige l'authentification et la permission d'invoquer", async () => {
    expect((await app.inject({ method: "GET", url: "/conversations" })).statusCode).toBe(401);
    const observer = await as(OBSERVER_ID);
    expect(
      (await app.inject({ method: "GET", url: "/conversations", headers: observer })).statusCode,
    ).toBe(200);
    for (const url of [
      `/agents/${FINANCE.id}/invoke/stream`,
      `/conversations/${ROOM_ID}/messages`,
    ]) {
      const response = await app.inject({
        method: "POST",
        url,
        headers: observer,
        payload: { message: "Bonjour" },
      });
      expect(response.statusCode).toBe(403);
    }
  });

  it("conversation directe : flux SSE (texte, métadonnées, titre automatique) et message enregistré", async () => {
    const { response, events } = await stream(`/agents/${FINANCE.id}/invoke/stream`, {
      message: "Où en est la trésorerie ?",
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    const types = events.map((event) => event.type);
    expect(types[0]).toBe("turn_start");
    expect(types).toContain("start");
    expect(types.at(-1)).toBe("done");
    expect(
      of(events, "delta")
        .map((event) => event.text)
        .join(""),
    ).toBe("La trésorerie est saine.");
    const end = of(events, "turn_end")[0]!;
    expect(end.result.usage).toEqual({ inputTokens: 120, outputTokens: 30 });
    expect(end.result.model).toContain("claude");
    expect(end.result.durationMs).toBeGreaterThanOrEqual(0);
    expect(of(events, "title")[0]!.title).toBe("Budget et ventes du trimestre");
    expect(rt.titles[of(events, "start")[0]!.conversationId]).toBe("Budget et ventes du trimestre");
    expect(
      rt.messages.some((m) => m.senderType === "agent" && m.content === end.result.reply),
    ).toBe(true);
  });

  it("conversation directe : un agent inconnu est refusé avant l'ouverture du flux", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/agents/${ROOM_ID}/invoke/stream`,
      headers: await pdg(),
      payload: { message: "Bonjour" },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe("not_found");
  });

  it("historique : liste, recherche, détail, renommage et archivage", async () => {
    const headers = await pdg();
    const list = await app.inject({
      method: "GET",
      url: "/conversations?status=archived&kind=direct&limit=10",
      headers,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(updates).toContainEqual({
      list: expect.objectContaining({ status: "archived", kind: "direct", limit: 10 }),
    });

    const search = await app.inject({
      method: "GET",
      url: "/conversations/search?q=tr%C3%A9sorerie",
      headers,
    });
    expect(search.json().items[0].snippet).toContain("<<trésorerie>>");
    expect(
      (await app.inject({ method: "GET", url: "/conversations/search?q=a", headers })).statusCode,
    ).toBe(400);

    const detail = await app.inject({
      method: "GET",
      url: `/conversations/${MISSION_ROOM_ID}`,
      headers,
    });
    expect(detail.json().missionReference).toBe("M-2027-000001");
    expect(
      (await app.inject({ method: "GET", url: `/conversations/${UNKNOWN}`, headers })).statusCode,
    ).toBe(404);

    const patch = await app.inject({
      method: "PATCH",
      url: `/conversations/${ROOM_ID}`,
      headers,
      payload: { title: "Revue budgétaire", status: "archived" },
    });
    expect(patch.statusCode).toBe(200);
    expect(updates).toContainEqual({
      update: { id: ROOM_ID, change: { title: "Revue budgétaire", status: "archived" } },
    });
    const empty = await app.inject({
      method: "PATCH",
      url: `/conversations/${ROOM_ID}`,
      headers,
      payload: {},
    });
    expect(empty.statusCode).toBe(400);
  });

  it("salles : création (2 directeurs au moins) et changement de participants", async () => {
    const headers = await pdg();
    const tooFew = await app.inject({
      method: "POST",
      url: "/conversations/rooms",
      headers,
      payload: { kind: "group", agentIds: [FINANCE.id] },
    });
    expect(tooFew.statusCode).toBe(400);
    const ok = await app.inject({
      method: "POST",
      url: "/conversations/rooms",
      headers,
      payload: { kind: "meeting", title: "Comité", agentIds: [FINANCE.id, SALES.id] },
    });
    expect(ok.statusCode).toBe(201);
    expect(createdRooms).toEqual([
      { kind: "meeting", title: "Comité", agentIds: [FINANCE.id, SALES.id] },
    ]);
    const put = await app.inject({
      method: "PUT",
      url: `/conversations/${ROOM_ID}/participants`,
      headers,
      payload: { agentIds: [FINANCE.id, SALES.id] },
    });
    expect(put.statusCode).toBe(200);
    expect(participantUpdates).toHaveLength(1);
  });

  it("mission multi-directeurs : tous les directeurs répondent, chacun avec ses métadonnées", async () => {
    const before = rt.messages.length;
    const { events } = await stream(`/conversations/${MISSION_ROOM_ID}/messages`, {
      message: "Quel est notre risque principal ?",
    });
    const room = of(events, "room")[0]!;
    expect(room.reference).toBe("M-2027-000001");
    expect(room.agents.map((a) => a.name).sort()).toEqual(
      [FINANCE.displayName, SALES.displayName].sort(),
    );
    const ends = of(events, "turn_end");
    expect(ends.map((e) => e.agentId).sort()).toEqual([FINANCE.id, SALES.id].sort());
    expect(ends.every((e) => e.result.usage.outputTokens === 30)).toBe(true);
    // Messages enregistrés : celui du PDG puis une réponse par directeur, rattachées au message du PDG.
    const added = rt.messages.slice(before);
    expect(added).toHaveLength(3);
    const user = added.find((m) => m.senderType === "user")!;
    expect(user.senderAgentId).toBeNull();
    expect(added.filter((m) => m.senderType === "agent").every((m) => m.replyTo === user.id)).toBe(
      true,
    );
    expect(of(events, "title")).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("réunion : tour de parole séquentiel, un directeur peut passer, les mentions limitent la parole", async () => {
    passing.add("sales");
    const first = await stream(`/conversations/${MEETING_ID}/messages`, {
      message: "Des remarques ?",
    });
    passing.clear();
    const turns = of(first.events, "turn_end");
    expect(turns.map((t) => [t.agentId, t.result.skipped])).toEqual([
      [FINANCE.id, false],
      [SALES.id, true],
    ]);
    expect(
      first.events.findIndex((e) => e.type === "turn_end" && e.agentId === FINANCE.id),
    ).toBeLessThan(
      first.events.findIndex((e) => e.type === "turn_start" && e.agentId === SALES.id),
    );

    const mention = await stream(`/conversations/${MEETING_ID}/messages`, {
      message: "@directeur-commercial votre avis ?",
      mentions: [SALES.slug],
    });
    expect(of(mention.events, "turn_end").map((t) => t.agentId)).toEqual([SALES.id]);
  });

  it("une conversation archivée ou directe ne reçoit pas de tour de salle", async () => {
    const headers = await pdg();
    const archived = await app.inject({
      method: "POST",
      url: `/conversations/${ARCHIVED_ID}/messages`,
      headers,
      payload: { message: "Bonjour" },
    });
    expect(archived.statusCode).toBe(409);
    const direct = await app.inject({
      method: "POST",
      url: `/conversations/${ROOM_ID}/messages`,
      headers,
      payload: { message: "Bonjour" },
    });
    expect(direct.statusCode).toBe(400);
  });

  it("synthèse et livrable : le directeur pilote de la mission rédige et publie", async () => {
    const synthesis = await stream(`/conversations/${MISSION_ROOM_ID}/consolidate`, {});
    const turn = of(synthesis.events, "turn_end")[0]!;
    expect(turn.agentId).toBe(SALES.id);
    expect(rt.messages.at(-1)?.metadata).toMatchObject({ kind: "synthesis" });

    const deliverable = await stream(`/conversations/${MISSION_ROOM_ID}/deliverable`, {
      agentId: FINANCE.id,
    });
    expect(of(deliverable.events, "deliverable")).toHaveLength(1);
    expect(rt.deliverables.at(-1)).toMatchObject({ agentId: FINANCE.id, missionId: MISSION_ID });

    const stranger = await app.inject({
      method: "POST",
      url: `/conversations/${MISSION_ROOM_ID}/consolidate`,
      headers: await pdg(),
      payload: { agentId: ROOM_ID },
    });
    expect(stranger.statusCode).toBe(400);
  });

  it("POST /missions/team : crée la mission, ouvre la salle et fait répondre tous les directeurs", async () => {
    const { events } = await stream("/missions/team", {
      title: "Plan 2027",
      message: "Préparez le plan 2027.",
      agentIds: [FINANCE.id, SALES.id],
      leadAgentId: SALES.id,
      priority: "high",
    });
    expect(events[0]).toMatchObject({
      type: "room",
      conversationId: MISSION_ROOM_ID,
      reference: "M-2027-000001",
    });
    expect(teamMissions).toEqual([
      expect.objectContaining({ title: "Plan 2027", leadAgentId: SALES.id, priority: "high" }),
    ]);
    expect(of(events, "turn_end")).toHaveLength(2);

    const invalid = await app.inject({
      method: "POST",
      url: "/missions/team",
      headers: await pdg(),
      payload: { message: "Seul", agentIds: [FINANCE.id] },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("socket réel : le premier fragment arrive avant la fin, et « Arrêter » annule l'appel au modèle", async () => {
    const original = provider.generate;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let sawAbort = false;
    provider.generate = async (request) => {
      if ((request.system ?? "").includes("génères des titres")) return original(request);
      request.onTextDelta?.("Début de réponse");
      request.signal?.addEventListener("abort", () => {
        sawAbort = true;
        release();
      });
      await gate;
      if (request.signal?.aborted) throw new Error("annulé");
      return original(request);
    };
    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const controller = new AbortController();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/agents/${FINANCE.id}/invoke/stream`, {
        method: "POST",
        headers: { ...(await pdg()), "content-type": "application/json" },
        body: JSON.stringify({ message: "Réponds lentement" }),
        signal: controller.signal,
      });
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let received = "";
      while (!received.includes("Début de réponse")) {
        const { value, done } = await reader.read();
        if (done) break;
        received += decoder.decode(value);
      }
      // Le texte est déjà arrivé alors que le modèle n'a pas fini : c'est du vrai streaming.
      expect(received).toContain("Début de réponse");
      expect(sawAbort).toBe(false);
      controller.abort();
      await vi.waitFor(() => expect(sawAbort).toBe(true), { timeout: 3000 });
    } finally {
      provider.generate = original;
      release();
    }
  });

  it("une erreur du moteur arrive comme événement `error`, sans couper les autres directeurs", async () => {
    const original = provider.generate;
    provider.generate = async (request) => {
      if ((request.system ?? "").includes("Tu es Directeur commercial IA")) {
        throw new Error("panne fournisseur");
      }
      return original(request);
    };
    try {
      const { events } = await stream(`/conversations/${MISSION_ROOM_ID}/messages`, {
        message: "Point rapide ?",
      });
      expect(of(events, "error").map((e) => e.agentId)).toEqual([SALES.id]);
      expect(of(events, "turn_end").map((e) => e.agentId)).toEqual([FINANCE.id]);
      expect(events.at(-1)).toEqual({ type: "done" });
    } finally {
      provider.generate = original;
    }
  });
});

const UNKNOWN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
