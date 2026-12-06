import { AIEngine, type AIProvider, type GenerateRequest } from "@primeo/ai-engine";
import type {
  AccessStore,
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
  ConversationStore,
} from "@primeo/integrations/supabase";
import type { Agent, ChatMessage, ConversationSummary, StreamEvent } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
const DIRECT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEETING = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ARCHIVED = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const EMPTY = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const participant = (agent: Agent) => ({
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
  agents: Agent[],
  extra: Partial<ConversationSummary> = {},
): ConversationSummary => ({
  id,
  kind,
  title: "Titre",
  titleSource: "manual",
  status: "open",
  missionId: null,
  lastMessageAt: null,
  createdAt: "2027-01-01T00:00:00.000Z",
  archivedAt: null,
  pinnedAt: null,
  folderId: null,
  participants: agents.map(participant),
  ...extra,
});

const readEvents = (payload: string): StreamEvent[] =>
  payload
    .split("\n\n")
    .map((block) => block.split("\n").find((line) => line.startsWith("data: ")))
    .filter((line): line is string => line !== undefined)
    .map((line) => JSON.parse(line.slice(6)) as StreamEvent);

describe("API — contrôle de la génération (régénérer, modifier)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const env = parseApiEnv({
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  });
  const pdg = async () => ({ authorization: `Bearer ${await auth.token(EXECUTIVE_ID)}` });

  const rt = fakeRuntime({ agents: [FINANCE, SALES] });
  const requests: GenerateRequest[] = [];
  const rewinds: { id: string; from: string; expect?: string | undefined }[] = [];
  const superseded = new Set<string>();
  let generation = 0;

  const provider: AIProvider = {
    id: "anthropic",
    async generate(request) {
      requests.push({ ...request, messages: [...request.messages] });
      generation += 1;
      const text = `Réponse n°${generation}`;
      request.onTextDelta?.(text);
      return {
        provider: "anthropic",
        model: request.model,
        text,
        toolCalls: [],
        finishReason: "stop",
        usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 },
        latencyMs: 1,
        message: { role: "assistant", content: text },
        servedByFallbackModel: false,
        warnings: [],
      };
    },
  };

  const visible = (conversationId: string) =>
    rt.messages.filter((m) => m.conversationId === conversationId && !superseded.has(m.id));

  const conversationStore = {
    async get(id: string) {
      const known: Record<string, ConversationSummary> = {
        [DIRECT]: summary(DIRECT, "direct", [FINANCE]),
        [MEETING]: summary(MEETING, "meeting", [FINANCE, SALES]),
        [ARCHIVED]: summary(ARCHIVED, "direct", [FINANCE], {
          status: "archived",
          archivedAt: "2027-01-02T00:00:00.000Z",
        }),
        [EMPTY]: summary(EMPTY, "direct", [FINANCE]),
      };
      const conversation = known[id];
      if (!conversation) return null;
      const messages: ChatMessage[] = visible(id).map((m) => ({
        id: m.id,
        senderType: m.senderType,
        senderAgentId: m.senderAgentId,
        senderName: null,
        content: m.content,
        createdAt: m.createdAt,
        replyToId: null,
        attachments: [],
        model: null,
        inputTokens: null,
        outputTokens: null,
        durationMs: null,
        toolCalls: [],
        kind: null,
      }));
      return { conversation, messages, missionReference: null };
    },
    async rewind(id: string, from: string, expectSender?: string) {
      rewinds.push({ id, from, expect: expectSender });
      const all = rt.messages.filter((m) => m.conversationId === id);
      const index = all.findIndex((m) => m.id === from);
      for (const message of all.slice(index)) superseded.add(message.id);
      return all.length - index;
    },
  } as unknown as ConversationStore;

  const agentStore = {
    get: async (id: string) => [FINANCE, SALES].find((agent) => agent.id === id) ?? null,
    listTools: async () => [],
  } as unknown as AgentStore;
  const runtimeStore = {
    ...rt.runtime,
    listMessages: async (conversationId: string, limit: number) =>
      (await rt.runtime.listMessages(conversationId, 1000))
        .filter((m) => !superseded.has(m.id))
        .slice(-limit),
    getGrants: async () => [],
    safeguardCheck: async () => ({ allowed: true }),
    outputRules: async () => [],
    recordOutputValidation: async () => undefined,
    reportQuotaViolation: async () => undefined,
  } as unknown as AgentRuntimeStore;

  const seed = (
    conversationId: string,
    items: { sender: "user" | "agent"; agent?: Agent; text: string }[],
  ) => {
    const ids: string[] = [];
    items.forEach((item, index) => {
      const id = `10000000-0000-4000-8000-${String(rt.messages.length + 1).padStart(12, "0")}`;
      ids.push(id);
      rt.messages.push({
        id,
        conversationId,
        senderType: item.sender,
        senderAgentId: item.agent?.id ?? null,
        content: item.text,
        createdAt: new Date(Date.UTC(2026, 11, 1, 10, index)).toISOString(),
        attachments: [],
      });
    });
    return ids;
  };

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
  beforeEach(() => {
    rt.messages.length = 0;
    rewinds.length = 0;
    requests.length = 0;
    superseded.clear();
    generation = 0;
  });

  const post = async (url: string, payload: object = {}) => {
    const response = await app.inject({ method: "POST", url, headers: await pdg(), payload });
    return { response, events: readEvents(response.payload) };
  };

  it("exige l'authentification et la permission d'invoquer", async () => {
    const url = `/conversations/${DIRECT}/regenerate`;
    expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(401);
    const observer = { authorization: `Bearer ${await auth.token(OBSERVER_ID)}` };
    expect(
      (await app.inject({ method: "POST", url, headers: observer, payload: {} })).statusCode,
    ).toBe(403);
  });

  it("régénère la dernière réponse d'une conversation directe sans nouveau message du PDG", async () => {
    const [user, reply] = seed(DIRECT, [
      { sender: "user", text: "Où en est la trésorerie ?" },
      { sender: "agent", agent: FINANCE, text: "Ancienne réponse" },
    ]);
    const { response, events } = await post(`/conversations/${DIRECT}/regenerate`);
    expect(response.statusCode).toBe(200);
    expect(rewinds).toEqual([{ id: DIRECT, from: reply, expect: undefined }]);
    const start = events.find((e) => e.type === "start");
    expect(start).toMatchObject({ type: "start", userMessageId: null });
    expect(
      events
        .filter((e): e is Extract<StreamEvent, { type: "delta" }> => e.type === "delta")
        .map((e) => e.text)
        .join(""),
    ).toBe("Réponse n°1");
    expect(events.at(-1)?.type).toBe("done");
    // Le message du PDG n'est pas dupliqué ; l'ancienne réponse est remplacée, pas supprimée.
    expect(rt.messages.filter((m) => m.senderType === "user")).toHaveLength(1);
    expect(rt.messages.find((m) => m.id === reply)).toBeDefined();
    expect(visible(DIRECT).map((m) => m.content)).toEqual([
      "Où en est la trésorerie ?",
      "Réponse n°1",
    ]);
    // L'IA reçoit l'historique qui se termine par le message du PDG (pas l'ancienne réponse).
    const sent = requests[0]!.messages;
    expect(sent.at(-1)).toMatchObject({ role: "user" });
    expect(JSON.stringify(sent)).not.toContain("Ancienne réponse");
    expect(user).toBeTruthy();
  });

  it("modifie un message du PDG : le message et la suite sont écartés, la nouvelle version est traitée", async () => {
    const [first] = seed(DIRECT, [
      { sender: "user", text: "Question A" },
      { sender: "agent", agent: FINANCE, text: "Réponse A" },
      { sender: "user", text: "Question B" },
      { sender: "agent", agent: FINANCE, text: "Réponse B" },
    ]);
    const secondUser = rt.messages[2]!.id;
    const { response } = await post(`/conversations/${DIRECT}/edit`, {
      messageId: secondUser,
      message: "Question B reformulée",
    });
    expect(response.statusCode).toBe(200);
    expect(rewinds).toEqual([{ id: DIRECT, from: secondUser, expect: "user" }]);
    expect(visible(DIRECT).map((m) => m.content)).toEqual([
      "Question A",
      "Réponse A",
      "Question B reformulée",
      "Réponse n°1",
    ]);
    expect(JSON.stringify(requests[0]!.messages)).not.toContain("Réponse B");
    expect(JSON.stringify(requests[0]!.messages)).toContain("Réponse A");
    expect(first).toBeTruthy();
  });

  it("refuse : conversation archivée, inconnue, sans message, message vide", async () => {
    expect((await post(`/conversations/${ARCHIVED}/regenerate`)).response.statusCode).toBe(409);
    expect(
      (await post(`/conversations/ffffffff-ffff-4fff-8fff-ffffffffffff/regenerate`)).response
        .statusCode,
    ).toBe(404);
    // Aucun message du PDG : rien à régénérer.
    const nothing = await post(`/conversations/${EMPTY}/regenerate`);
    expect(nothing.response.statusCode).toBe(400);
    expect(nothing.response.json().error).toBe("validation_error");
    const empty = await app.inject({
      method: "POST",
      url: `/conversations/${DIRECT}/edit`,
      headers: await pdg(),
      payload: { messageId: DIRECT, message: "  " },
    });
    expect(empty.statusCode).toBe(400);
  });

  it("régénère un tour de réunion : réponses du tour remplacées, les directeurs répondent au même message", async () => {
    const [user, firstReply] = seed(MEETING, [
      { sender: "user", text: "Faisons le point" },
      { sender: "agent", agent: FINANCE, text: "Ancien avis finance" },
      { sender: "agent", agent: SALES, text: "Ancien avis ventes" },
    ]);
    const { response, events } = await post(`/conversations/${MEETING}/regenerate`);
    expect(response.statusCode).toBe(200);
    expect(rewinds).toEqual([{ id: MEETING, from: firstReply, expect: undefined }]);
    expect(events.find((e) => e.type === "start")).toMatchObject({ userMessageId: user });
    const kept = visible(MEETING).map((m) => m.content);
    expect(kept[0]).toBe("Faisons le point");
    expect(kept).not.toContain("Ancien avis finance");
    expect(kept.length).toBeGreaterThan(1);
  });

  it("modifie un message dans une réunion : nouvelle demande enregistrée puis tour de parole", async () => {
    const [user] = seed(MEETING, [
      { sender: "user", text: "Premier sujet" },
      { sender: "agent", agent: FINANCE, text: "Avis" },
    ]);
    const { events } = await post(`/conversations/${MEETING}/edit`, {
      messageId: user,
      message: "Autre sujet",
    });
    expect(rewinds[0]).toEqual({ id: MEETING, from: user, expect: "user" });
    expect(events.find((e) => e.type === "room")).toBeDefined();
    const kept = visible(MEETING).map((m) => m.content);
    expect(kept[0]).toBe("Autre sujet");
    expect(kept).not.toContain("Avis");
  });
});
