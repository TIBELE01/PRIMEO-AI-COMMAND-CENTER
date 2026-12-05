import { PINNED_IMPORTANCE, type MemoryEntry } from "@primeo/shared";
import { DEFAULT_MEMORY_POLICY, type MemoryPolicy } from "./policy";
import { estimateTokens } from "./tokens";

export type CompactionPlan =
  | { needed: false; reason: string; tokens: number }
  | {
      needed: true;
      /** « entries » : résumé d'entrées brutes ; « summaries » : fusion de résumés anciens. */
      level: "entries" | "summaries";
      reason: string;
      sources: MemoryEntry[];
      tokens: number;
    };

const byDate = (a: MemoryEntry, b: MemoryEntry) =>
  Date.parse(a.coversFrom ?? a.createdAt) - Date.parse(b.coversFrom ?? b.createdAt);

/**
 * Décide s'il faut compacter, et quoi. Fonction pure : elle ne touche ni la base ni le modèle.
 *
 * - Niveau 2 (prioritaire) : trop de résumés vivants → les plus anciens sont fusionnés en un seul
 *   (« résumé de résumés »), ce qui borne la taille de la mémoire longue.
 * - Niveau 1 : les entrées brutes dépassent le seuil de jetons ou d'entrées → les plus anciennes
 *   sont résumées, en gardant les `keepRecentEntries` plus récentes et les entrées épinglées.
 */
export function planCompaction(
  entries: MemoryEntry[],
  options: { policy?: Partial<MemoryPolicy>; force?: boolean } = {},
): CompactionPlan {
  const policy = { ...DEFAULT_MEMORY_POLICY, ...options.policy };
  const live = entries.filter((entry) => entry.summarizedInto === null);
  const summaries = live.filter((entry) => entry.kind === "summary").sort(byDate);
  const raw = live.filter((entry) => entry.kind !== "summary").sort(byDate);
  const rawTokens = raw.reduce((sum, entry) => sum + estimateTokens(entry.content), 0);

  if (summaries.length > policy.maxLiveSummaries) {
    // On fusionne la moitié la plus ancienne (au moins 2), dans la limite du lot.
    const count = Math.max(2, Math.ceil(summaries.length / 2));
    const sources = takeWithinBudget(summaries.slice(0, count), policy.maxSourceTokensPerRun);
    if (sources.length >= 2) {
      return {
        needed: true,
        level: "summaries",
        reason: `${summaries.length} résumés vivants (maximum ${policy.maxLiveSummaries}) : fusion des plus anciens.`,
        sources,
        tokens: sources.reduce((sum, entry) => sum + estimateTokens(entry.content), 0),
      };
    }
  }

  const candidates = raw
    .slice(0, Math.max(0, raw.length - policy.keepRecentEntries))
    .filter((entry) => entry.importance < PINNED_IMPORTANCE);
  const overTokens = rawTokens > policy.triggerTokens;
  const overEntries = raw.length > policy.triggerEntries;

  if (!options.force && !overTokens && !overEntries) {
    return {
      needed: false,
      reason: `Mémoire sous les seuils (${raw.length} entrées, ≈ ${rawTokens} jetons).`,
      tokens: rawTokens,
    };
  }
  const sources = takeWithinBudget(candidates, policy.maxSourceTokensPerRun);
  if (sources.length === 0) {
    return {
      needed: false,
      reason: "Rien à résumer : les entrées restantes sont récentes ou épinglées.",
      tokens: rawTokens,
    };
  }
  return {
    needed: true,
    level: "entries",
    reason: overTokens
      ? `Entrées brutes ≈ ${rawTokens} jetons (seuil ${policy.triggerTokens}).`
      : overEntries
        ? `${raw.length} entrées brutes (seuil ${policy.triggerEntries}).`
        : "Compaction demandée.",
    sources,
    tokens: sources.reduce((sum, entry) => sum + estimateTokens(entry.content), 0),
  };
}

/** Prend les entrées les plus anciennes tant que le lot tient dans le budget (au moins une). */
function takeWithinBudget(entries: MemoryEntry[], budget: number): MemoryEntry[] {
  const taken: MemoryEntry[] = [];
  let used = 0;
  for (const entry of entries) {
    const cost = estimateTokens(entry.content);
    if (taken.length > 0 && used + cost > budget) break;
    taken.push(entry);
    used += cost;
  }
  return taken;
}
