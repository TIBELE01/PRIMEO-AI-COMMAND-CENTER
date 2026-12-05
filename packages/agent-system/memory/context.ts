import { PINNED_IMPORTANCE, MEMORY_KIND_LABELS, type MemoryEntry } from "@primeo/shared";
import { DEFAULT_MEMORY_POLICY } from "./policy";
import { estimateTokens } from "./tokens";

export interface MemoryContext {
  /** Bloc prêt à être ajouté au prompt système (vide si l'agent n'a aucune mémoire). */
  text: string;
  tokens: number;
  budget: number;
  included: MemoryEntry[];
  omitted: number;
}

const DAY_MS = 86_400_000;

/**
 * Priorité d'une entrée brute : l'importance domine, la fraîcheur départage (demi-vie d'une
 * semaine). Les entrées épinglées (importance 5) passent avant tout le reste.
 */
function score(entry: MemoryEntry, now: number): number {
  const ageDays = Math.max(0, (now - Date.parse(entry.createdAt)) / DAY_MS);
  const freshness = 0.5 ** (ageDays / 7);
  const pinned = entry.importance >= PINNED_IMPORTANCE ? 100 : 0;
  return pinned + entry.importance + 2 * freshness;
}

function describe(entry: MemoryEntry): string {
  const date = entry.createdAt.slice(0, 10);
  if (entry.kind === "summary") {
    const from = entry.coversFrom?.slice(0, 10) ?? date;
    const to = entry.coversTo?.slice(0, 10) ?? date;
    return `[Résumé du ${from} au ${to}, ${entry.sourceCount ?? "?"} entrées] ${entry.content}`;
  }
  return `[${date} · ${MEMORY_KIND_LABELS[entry.kind]}] ${entry.content}`;
}

/**
 * Construit le contexte mémoire envoyé au modèle, sans jamais dépasser `budgetTokens` :
 *  1. les résumés vivants les plus récents (la mémoire « longue », déjà condensée) ;
 *  2. les entrées brutes par priorité (épinglées, importantes, récentes) jusqu'à épuisement du budget ;
 *  3. restitution dans l'ordre chronologique, pour un récit cohérent.
 * Les entrées déjà absorbées par un résumé (`summarizedInto`) sont ignorées : le résumé les remplace.
 */
export function buildMemoryContext(
  entries: MemoryEntry[],
  options: { budgetTokens?: number; now?: Date } = {},
): MemoryContext {
  const budget = options.budgetTokens ?? DEFAULT_MEMORY_POLICY.contextBudgetTokens;
  const now = (options.now ?? new Date()).getTime();
  const live = entries.filter((entry) => entry.summarizedInto === null);
  const summaries = live
    .filter((entry) => entry.kind === "summary")
    .sort((a, b) => Date.parse(b.coversTo ?? b.createdAt) - Date.parse(a.coversTo ?? a.createdAt));
  const raw = live
    .filter((entry) => entry.kind !== "summary")
    .sort((a, b) => score(b, now) - score(a, now));

  const chosen: MemoryEntry[] = [];
  let used = 0;
  // Le résumé est consommé en entier ou pas du tout : un résumé tronqué serait trompeur.
  for (const entry of [...summaries, ...raw]) {
    const cost = estimateTokens(describe(entry));
    if (used + cost > budget) continue;
    chosen.push(entry);
    used += cost;
  }
  chosen.sort(
    (a, b) => Date.parse(a.coversFrom ?? a.createdAt) - Date.parse(b.coversFrom ?? b.createdAt),
  );

  const text =
    chosen.length === 0
      ? ""
      : `## Mémoire opérationnelle\n${chosen.map((entry) => `- ${describe(entry)}`).join("\n")}`;
  return {
    text,
    tokens: text ? estimateTokens(text) : 0,
    budget,
    included: chosen,
    omitted: live.length - chosen.length,
  };
}
