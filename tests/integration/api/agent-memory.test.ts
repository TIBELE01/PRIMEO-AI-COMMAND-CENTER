import { AIEngine, type AIProvider } from "@primeo/ai-engine";
import type { AccessStore, AgentMemoryStore, AgentStore } from "@primeo/integrations/supabase";
import { estimateEntryTokens } from "@primeo/integrations/supabase";
import type { Agent, MemoryEntry } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const UNKNOWN_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const agent = {
  id: AGENT_ID,
  displayName: "Léa Marchand",
  modelProvider: "anthropic",
  modelName: "claude-sonnet-5-5",
} as Agent;
const agents = {
  get: async (id: string) => (id === AGENT_ID ? agent : null),
} as unknown as AgentStore;

function memoryStore() {
  const all: MemoryEntry[] = [];
  let n = 0;
  const make = (partial: Partial<MemoryEntry>): MemoryEntry => {
    n += 1;
    return {
      id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      agentId: AGENT_ID,
      kind: "learning",
      scope: "working",
      content: "x",
      importance: 3,
      source: "manual",
      createdAt: new Date(Date.UTC(2027, 0, 1) + n * 3_600_000).toISOString(),
      summarizedInto: null,
      coversFrom: null,
      coversTo: null,
      sourceCount: null,
      ...partial,
    };
  };
  const store: AgentMemoryStore = {
    async list(_id, query) {
      return all
        .filter((e) =>
          query.view === "live"
            ? e.summarizedInto === null
            : query.view === "archived"
              ? e.summarizedInto !== null
              : true,
        )
        .filter((e) => !query.kind || e.kind === query.kind)
        .slice(0, query.limit);
    },
    async listLive() {
      return all.filter((e) => e.summarizedInto === null);
    },
    async stats() {
      const live = all.filter((e) => e.summarizedInto === null);
      return {
        live: live.filter((e) => e.kind !== "summary").length,
        summaries: live.filter((e) => e.kind === "summary").length,
        archived: all.filter((e) => e.summarizedInto !== null).length,
        liveTokens: live.reduce((s, e) => s + estimateEntryTokens(e.content), 0),
      };
    },
    async add(_id, input) {
      const entry = make({ ...input, scope: input.importance >= 5 ? "long_term" : "working" });
      all.push(entry);
      return entry;
    },
    async remove(_id, memoryId) {
      const i = all.findIndex((e) => e.id === memoryId);
      if (i < 0) return false;
      all.splice(i, 1);
      for (const e of all) if (e.summarizedInto === memoryId) e.summarizedInto = null;
      return true;
    },
    async applySummary(_id, draft) {
      const summary = make({
        kind: "summary",
        scope: "long_term",
        content: draft.content,
        importance: draft.importance,
        source: "compaction",
        coversFrom: draft.coversFrom,
        coversTo: draft.coversTo,
        sourceCount: draft.sourceIds.length,
      });
      all.push(summary);
      for (const e of all) if (draft.sourceIds.includes(e.id)) e.summarizedInto = summary.id;
      return summary;
    },
  };
  return { store, all };
}

const provider: AIProvider = {
  id: "anthropic",
  async generate(request) {
    const text = "- Décision : on poursuit la prospection.";
    return {
      provider: "anthropic",
      model: request.model,
      text,
      toolCalls: [],
      finishReason: "stop",
      usage: { inputTokens: 1, outputTokens: 1 } as never,
      latencyMs: 1,
      message: { role: "assistant", content: text },
      servedByFallbackModel: false,
      warnings: [],
    };
  },
};

describe("API — mémoire opérationnelle des agents", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let bare: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const memory = memoryStore();
  const as = async (userId: string) => ({ authorization: `Bearer ${await auth.token(userId)}` });
  const pdg = () => as(EXECUTIVE_ID);
  const observer = () => as(OBSERVER_ID);
  const env = parseApiEnv({
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  });

  beforeAll(async () => {
    auth = await createTestAuth();
    const common = () => ({
      verifyAccessToken: auth.verifyAccessToken,
      loadUserProfile: auth.loadUserProfile,
      createAccessStore: (token: string) =>
        ({
          async myPermissions() {
            return decodeJwt(token).sub === EXECUTIVE_ID
              ? ["agents.read", "agents.manage"]
              : ["agents.read"];
          },
        }) as unknown as AccessStore,
      createAgentStore: () => agents,
      createAgentMemoryStore: () => memory.store,
    });
    app = await buildApp(env, { ...common(), aiEngine: new AIEngine().register(provider) });
    bare = await buildApp(env, { ...common(), aiEngine: new AIEngine() });
    await Promise.all([app.ready(), bare.ready()]);
  });
  afterAll(async () => {
    await Promise.all([app.close(), bare.close()]);
  });

  it("exige l'authentification et les bonnes permissions", async () => {
    expect(
      (await app.inject({ method: "GET", url: `/agents/${AGENT_ID}/memory` })).statusCode,
    ).toBe(401);
    const write = await app.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/memory`,
      headers: await observer(),
      payload: { kind: "decision", content: "x" },
    });
    expect(write.statusCode).toBe(403);
    const compact = await app.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/memory/compact`,
      headers: await observer(),
      payload: {},
    });
    expect(compact.statusCode).toBe(403);
  });

  it("ajoute des entrées valides, refuse les invalides et le type « summary »", async () => {
    const post = async (payload: unknown) =>
      app.inject({
        method: "POST",
        url: `/agents/${AGENT_ID}/memory`,
        headers: await pdg(),
        payload: payload as never,
      });
    const ok = await post({ kind: "decision", content: "Geler le budget Q2", importance: 5 });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ kind: "decision", importance: 5, scope: "long_term" });
    expect((await post({ kind: "summary", content: "faux résumé" })).statusCode).toBe(400);
    expect((await post({ kind: "learning", content: "  " })).statusCode).toBe(400);
    expect((await post({ kind: "learning", content: "ok", importance: 9 })).statusCode).toBe(400);
    expect((await post({ kind: "learning", content: "x".repeat(8001) })).statusCode).toBe(400);
    const missing = await app.inject({
      method: "POST",
      url: `/agents/${UNKNOWN_ID}/memory`,
      headers: await pdg(),
      payload: { kind: "learning", content: "ok" },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("liste la mémoire avec ses statistiques et filtre par type", async () => {
    const list = await app.inject({
      method: "GET",
      url: `/agents/${AGENT_ID}/memory?kind=decision`,
      headers: await observer(),
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().stats).toMatchObject({ live: 1, summaries: 0, archived: 0 });
  });

  it("ne compacte pas sous les seuils, mais compacte avec `force` et conserve les épinglées", async () => {
    for (let i = 0; i < 30; i += 1) {
      await app.inject({
        method: "POST",
        url: `/agents/${AGENT_ID}/memory`,
        headers: await pdg(),
        payload: {
          kind: "exchange",
          content: `Échange ${i} avec un prospect, détails commerciaux.`,
        },
      });
    }
    const idle = await app.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/memory/compact`,
      headers: await pdg(),
      payload: {},
    });
    expect(idle.json()).toMatchObject({ compacted: false, summaryId: null });

    const forced = await app.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/memory/compact`,
      headers: await pdg(),
      payload: { force: true },
    });
    expect(forced.statusCode).toBe(200);
    const report = forced.json();
    expect(report.compacted).toBe(true);
    expect(report.sourceCount).toBe(15); // 31 entrées − 15 récentes − 1 épinglée
    expect(report.tokensAfter).toBeLessThan(report.tokensBefore);

    const stats = (
      await app.inject({
        method: "GET",
        url: `/agents/${AGENT_ID}/memory`,
        headers: await observer(),
      })
    ).json().stats;
    expect(stats).toMatchObject({ summaries: 1, archived: 15 });
    const archived = await app.inject({
      method: "GET",
      url: `/agents/${AGENT_ID}/memory?view=archived&limit=100`,
      headers: await observer(),
    });
    expect(archived.json().items).toHaveLength(15);
  });

  it("aperçu du contexte : résumé + entrées récentes + épinglée, borné par le budget", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/agents/${AGENT_ID}/memory/context`,
      headers: await observer(),
    });
    const context = response.json();
    expect(context.text).toContain("## Mémoire opérationnelle");
    expect(context.text).toContain("Geler le budget Q2");
    expect(context.text).toContain("Résumé du");
    expect(context.tokens).toBeLessThanOrEqual(context.budget);

    const tiny = (
      await app.inject({
        method: "GET",
        url: `/agents/${AGENT_ID}/memory/context?budget=200`,
        headers: await observer(),
      })
    ).json();
    expect(tiny.tokens).toBeLessThanOrEqual(210);
    expect(tiny.omitted).toBeGreaterThan(0);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/agents/${AGENT_ID}/memory/context?budget=10`,
          headers: await observer(),
        })
      ).statusCode,
    ).toBe(400);
  });

  it("supprimer le résumé ramène les entrées dans le contexte vivant", async () => {
    const summaryId = (
      await app.inject({
        method: "GET",
        url: `/agents/${AGENT_ID}/memory?kind=summary`,
        headers: await observer(),
      })
    ).json().items[0].id;
    const removed = await app.inject({
      method: "DELETE",
      url: `/agents/${AGENT_ID}/memory/${summaryId}`,
      headers: await pdg(),
    });
    expect(removed.statusCode).toBe(204);
    const stats = (
      await app.inject({
        method: "GET",
        url: `/agents/${AGENT_ID}/memory`,
        headers: await observer(),
      })
    ).json().stats;
    expect(stats).toMatchObject({ summaries: 0, archived: 0, live: 31 });
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/agents/${AGENT_ID}/memory/${summaryId}`,
          headers: await pdg(),
        })
      ).statusCode,
    ).toBe(404);
  });

  it("répond 503 avec un message clair quand aucun fournisseur d'IA n'est configuré", async () => {
    const response = await bare.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/memory/compact`,
      headers: await pdg(),
      payload: { force: true },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().message).toContain("clé");
  });
});
