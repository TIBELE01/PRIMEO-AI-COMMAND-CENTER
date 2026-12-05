import type { AgentMemoryStore } from "@primeo/integrations/supabase";
import type { CompactionReport, MemoryEntry } from "@primeo/shared";
import { planCompaction } from "./compaction";
import type { MemoryPolicy } from "./policy";
import type { Summarizer } from "./summarizer";
import { estimateTokens } from "./tokens";

/**
 * Compacte la mémoire d'un agent : planifie, résume, puis enregistre le résumé et y rattache les
 * sources en une seule opération (le store défait tout si le rattachement échoue). Les sources
 * restent en base, rattachées à leur résumé : rien n'est perdu et tout est auditable.
 * Idempotent : sous les seuils, ne fait rien.
 */
export async function compactMemory(params: {
  store: AgentMemoryStore;
  summarizer: Summarizer;
  agentId: string;
  agentName: string;
  policy?: Partial<MemoryPolicy>;
  force?: boolean;
}): Promise<CompactionReport> {
  const { store, summarizer, agentId, agentName } = params;
  const live = await store.listLive(agentId);
  const tokensBefore = totalTokens(live);
  const plan = planCompaction(live, {
    ...(params.policy ? { policy: params.policy } : {}),
    ...(params.force ? { force: params.force } : {}),
  });
  if (!plan.needed) {
    return {
      compacted: false,
      reason: plan.reason,
      sourceCount: 0,
      tokensBefore,
      tokensAfter: tokensBefore,
      summaryId: null,
    };
  }

  const sources = [...plan.sources].sort(
    (a, b) => Date.parse(a.coversFrom ?? a.createdAt) - Date.parse(b.coversFrom ?? b.createdAt),
  );
  const content = await summarizer.summarize({ agentName, entries: sources });
  const times = sources.flatMap((entry) => [
    Date.parse(entry.coversFrom ?? entry.createdAt),
    Date.parse(entry.coversTo ?? entry.createdAt),
  ]);
  const summary = await store.applySummary(agentId, {
    content,
    sourceIds: sources.map((entry) => entry.id),
    coversFrom: new Date(Math.min(...times)).toISOString(),
    coversTo: new Date(Math.max(...times)).toISOString(),
    // Un résumé hérite de l'importance de ses sources les plus importantes (plafonnée sous « épinglé »).
    importance: Math.min(4, Math.max(2, ...sources.map((entry) => entry.importance))),
  });
  const after = await store.listLive(agentId);
  return {
    compacted: true,
    reason: plan.reason,
    sourceCount: sources.length,
    tokensBefore,
    tokensAfter: totalTokens(after),
    summaryId: summary.id,
  };
}

function totalTokens(entries: MemoryEntry[]): number {
  return entries.reduce((sum, entry) => sum + estimateTokens(entry.content), 0);
}
