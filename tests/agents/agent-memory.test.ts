import { AIEngine, type AIProvider } from "@primeo/ai-engine";
import {
  buildMemoryContext,
  compactMemory,
  createAiSummarizer,
  DEFAULT_MEMORY_POLICY,
  estimateTokens,
  planCompaction,
  type Summarizer,
} from "@primeo/agent-system";
import type { AgentMemoryStore, SummaryDraft } from "@primeo/integrations/supabase";
import type { MemoryEntry, MemoryKind } from "@primeo/shared";
import { describe, expect, it } from "vitest";

const AGENT = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2027-02-01T12:00:00Z");
let counter = 0;

function entry(overrides: Partial<MemoryEntry> & { daysAgo?: number } = {}): MemoryEntry {
  const { daysAgo = 0, ...rest } = overrides;
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    agentId: AGENT,
    kind: "learning" as MemoryKind,
    scope: "working",
    content: `Note ${counter}`,
    importance: 3,
    source: "manual",
    createdAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
    summarizedInto: null,
    coversFrom: null,
    coversTo: null,
    sourceCount: null,
    ...rest,
  };
}

/** Store en mémoire fidèle au comportement de la base (rattachement des sources, suppression). */
function memoryStore(initial: MemoryEntry[]): AgentMemoryStore & { all: MemoryEntry[] } {
  const all = [...initial];
  return {
    all,
    async list() {
      return all;
    },
    async listLive() {
      return all.filter((e) => e.summarizedInto === null);
    },
    async stats() {
      throw new Error("non utilisé");
    },
    async add() {
      throw new Error("non utilisé");
    },
    async remove(_agentId, id) {
      const index = all.findIndex((e) => e.id === id);
      if (index < 0) return false;
      all.splice(index, 1);
      for (const e of all) if (e.summarizedInto === id) e.summarizedInto = null;
      return true;
    },
    async applySummary(_agentId, draft: SummaryDraft) {
      const summary = entry({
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
}

const fakeSummarizer = (calls: MemoryEntry[][] = []): Summarizer => ({
  async summarize({ entries }) {
    calls.push(entries);
    return `Résumé de ${entries.length} entrées`;
  },
});

const many = (count: number, make: (i: number) => Partial<MemoryEntry> & { daysAgo?: number }) =>
  Array.from({ length: count }, (_, i) => entry(make(i)));

describe("mémoire — contexte envoyé au modèle", () => {
  it("renvoie un contexte vide sans mémoire", () => {
    const context = buildMemoryContext([], { now: NOW });
    expect(context).toMatchObject({ text: "", tokens: 0, omitted: 0 });
  });

  it("ne dépasse jamais le budget, même avec une mémoire énorme", () => {
    const entries = many(500, (i) => ({ content: "x".repeat(400), daysAgo: i % 60 }));
    const context = buildMemoryContext(entries, { budgetTokens: 1000, now: NOW });
    expect(context.tokens).toBeLessThanOrEqual(1000 + 10);
    expect(context.included.length).toBeGreaterThan(0);
    expect(context.omitted).toBe(500 - context.included.length);
  });

  it("privilégie les entrées épinglées et importantes sur les récentes anodines", () => {
    const pinned = entry({
      content: "Décision du comité : budget gelé",
      importance: 5,
      daysAgo: 90,
      kind: "decision",
    });
    const trivial = many(40, () => ({
      content: "bavardage ".repeat(20),
      importance: 1,
      daysAgo: 0,
    }));
    const context = buildMemoryContext([...trivial, pinned], { budgetTokens: 300, now: NOW });
    expect(context.included.map((e) => e.id)).toContain(pinned.id);
    expect(context.text).toContain("Décision du comité");
  });

  it("ignore les entrées déjà résumées et présente le résumé en premier (ordre chronologique)", () => {
    const summary = entry({
      kind: "summary",
      scope: "long_term",
      content: "Synthèse janvier",
      coversFrom: "2027-01-01T00:00:00.000Z",
      coversTo: "2027-01-15T00:00:00.000Z",
      sourceCount: 12,
      daysAgo: 17,
    });
    const absorbed = entry({ content: "ancienne note", summarizedInto: summary.id, daysAgo: 30 });
    const recent = entry({ content: "note récente", daysAgo: 1 });
    const context = buildMemoryContext([recent, absorbed, summary], { now: NOW });
    expect(context.text).not.toContain("ancienne note");
    expect(context.text.indexOf("Synthèse janvier")).toBeLessThan(
      context.text.indexOf("note récente"),
    );
    expect(context.text).toContain("12 entrées");
  });
});

describe("mémoire — planification de la compaction", () => {
  it("ne fait rien sous les seuils", () => {
    const plan = planCompaction(many(10, () => ({})));
    expect(plan.needed).toBe(false);
  });

  it("se déclenche au-delà du nombre d'entrées et épargne les plus récentes et les épinglées", () => {
    const old = many(70, (i) => ({ daysAgo: 100 - i }));
    const pinned = entry({ importance: 5, daysAgo: 200 });
    const plan = planCompaction([...old, pinned]);
    expect(plan.needed).toBe(true);
    if (!plan.needed) return;
    expect(plan.level).toBe("entries");
    const ids = new Set(plan.sources.map((e) => e.id));
    expect(ids.has(pinned.id)).toBe(false);
    // Les 15 plus récentes restent brutes.
    for (const recent of old.slice(-DEFAULT_MEMORY_POLICY.keepRecentEntries)) {
      expect(ids.has(recent.id)).toBe(false);
    }
    // Les plus anciennes d'abord.
    expect(plan.sources[0]!.id).toBe(old[0]!.id);
  });

  it("se déclenche au-delà du volume de jetons", () => {
    const big = many(20, (i) => ({ content: "y".repeat(2000), daysAgo: 50 - i }));
    expect(planCompaction(big).needed).toBe(true);
  });

  it("découpe en lots : le texte envoyé au résumeur reste borné", () => {
    const big = many(40, (i) => ({ content: "z".repeat(3000), daysAgo: 80 - i }));
    const plan = planCompaction(big, { policy: { maxSourceTokensPerRun: 5000 } });
    expect(plan.needed && plan.tokens).toBeLessThanOrEqual(5000 + estimateTokens("z".repeat(3000)));
  });

  it("fusionne les plus anciens résumés quand il y en a trop (résumé de résumés)", () => {
    const summaries = many(8, (i) => ({
      kind: "summary" as const,
      scope: "long_term" as const,
      coversFrom: new Date(NOW.getTime() - (100 - i * 10) * 86_400_000).toISOString(),
      coversTo: new Date(NOW.getTime() - (95 - i * 10) * 86_400_000).toISOString(),
      sourceCount: 10,
    }));
    const plan = planCompaction(summaries);
    expect(plan.needed).toBe(true);
    if (!plan.needed) return;
    expect(plan.level).toBe("summaries");
    expect(plan.sources.every((e) => e.kind === "summary")).toBe(true);
    expect(plan.sources[0]!.id).toBe(summaries[0]!.id);
  });

  it("`force` compacte sous les seuils mais jamais ce qui est récent ou épinglé", () => {
    const entries = [
      ...many(20, (i) => ({ daysAgo: 30 - i })),
      entry({ importance: 5, daysAgo: 100 }),
    ];
    const plan = planCompaction(entries, { force: true });
    expect(plan.needed).toBe(true);
    const only = planCompaction(
      many(5, () => ({})),
      { force: true },
    );
    expect(only.needed).toBe(false);
  });
});

describe("mémoire — compaction de bout en bout", () => {
  it("résume les plus anciennes, garde les sources auditables et réduit le contexte", async () => {
    const entries = many(80, (i) => ({
      content: `Échange ${i} ${"détail ".repeat(30)}`,
      daysAgo: 100 - i,
    }));
    const store = memoryStore(entries);
    const calls: MemoryEntry[][] = [];
    const report = await compactMemory({
      store,
      summarizer: fakeSummarizer(calls),
      agentId: AGENT,
      agentName: "Léa",
    });
    expect(report.compacted).toBe(true);
    expect(report.sourceCount).toBeGreaterThan(0);
    expect(report.tokensAfter).toBeLessThan(report.tokensBefore);
    expect(report.summaryId).toBeTruthy();
    // Les sources restent en base, rattachées au résumé.
    const summary = store.all.find((e) => e.id === report.summaryId)!;
    expect(summary).toMatchObject({
      kind: "summary",
      scope: "long_term",
      sourceCount: report.sourceCount,
    });
    expect(store.all.filter((e) => e.summarizedInto === summary.id)).toHaveLength(
      report.sourceCount,
    );
    expect(store.all.filter((e) => e.kind !== "summary")).toHaveLength(80);
    // Le résumeur reçoit les entrées de la plus ancienne à la plus récente.
    const sent = calls[0]!;
    expect(sent.map((e) => e.createdAt)).toEqual([...sent.map((e) => e.createdAt)].sort());
    // La période couverte est celle des sources.
    expect(summary.coversFrom).toBe(sent[0]!.createdAt);
    expect(summary.coversTo).toBe(sent.at(-1)!.createdAt);
  });

  it("est idempotent : une seconde passe immédiate ne fait rien", async () => {
    const store = memoryStore(many(80, (i) => ({ daysAgo: 100 - i, content: "n".repeat(300) })));
    const first = await compactMemory({
      store,
      summarizer: fakeSummarizer(),
      agentId: AGENT,
      agentName: "Léa",
    });
    expect(first.compacted).toBe(true);
    const second = await compactMemory({
      store,
      summarizer: fakeSummarizer(),
      agentId: AGENT,
      agentName: "Léa",
    });
    expect(second.compacted).toBe(false);
  });

  it("supprimer un résumé ramène ses sources dans le contexte vivant (réversible)", async () => {
    const store = memoryStore(many(80, (i) => ({ daysAgo: 100 - i, content: "n".repeat(300) })));
    const report = await compactMemory({
      store,
      summarizer: fakeSummarizer(),
      agentId: AGENT,
      agentName: "Léa",
    });
    expect(await store.remove(AGENT, report.summaryId!)).toBe(true);
    expect(store.all.every((e) => e.summarizedInto === null)).toBe(true);
  });

  it("ne modifie rien si le résumeur échoue", async () => {
    const store = memoryStore(many(80, (i) => ({ daysAgo: 100 - i, content: "n".repeat(300) })));
    const failing: Summarizer = {
      async summarize() {
        throw new Error("fournisseur indisponible");
      },
    };
    await expect(
      compactMemory({ store, summarizer: failing, agentId: AGENT, agentName: "Léa" }),
    ).rejects.toThrow("fournisseur indisponible");
    expect(store.all).toHaveLength(80);
    expect(store.all.every((e) => e.summarizedInto === null)).toBe(true);
  });
});

describe("mémoire — résumeur adossé au moteur d'IA", () => {
  function engineWith(text: string, seen: { system?: string; prompt?: string }) {
    const provider: AIProvider = {
      id: "anthropic",
      async generate(request) {
        seen.system = request.system ?? "";
        seen.prompt = String((request.messages[0] as { content: string }).content);
        return {
          provider: "anthropic",
          model: request.model,
          text,
          toolCalls: [],
          finishReason: "stop",
          usage: { inputTokens: 10, outputTokens: 5 } as never,
          latencyMs: 1,
          message: { role: "assistant", content: text },
          servedByFallbackModel: false,
          warnings: [],
        };
      },
    };
    return new AIEngine().register(provider);
  }

  it("envoie les entrées datées au modèle et renvoie son résumé", async () => {
    const seen: { system?: string; prompt?: string } = {};
    const summarizer = createAiSummarizer(
      engineWith("- Décision : budget gelé", seen),
      "anthropic/claude-sonnet-5-5",
    );
    const text = await summarizer.summarize({
      agentName: "Léa",
      entries: [entry({ kind: "decision", content: "Geler le budget Q2", importance: 5 })],
    });
    expect(text).toBe("- Décision : budget gelé");
    expect(seen.system).toContain("DÉCISIONS");
    expect(seen.prompt).toContain("Léa");
    expect(seen.prompt).toContain("Décision");
    expect(seen.prompt).toContain("Geler le budget Q2");
  });

  it("refuse un résumé vide", async () => {
    const summarizer = createAiSummarizer(engineWith("   ", {}), "anthropic/claude-sonnet-5-5");
    await expect(summarizer.summarize({ agentName: "Léa", entries: [entry()] })).rejects.toThrow(
      /vide/,
    );
  });
});
