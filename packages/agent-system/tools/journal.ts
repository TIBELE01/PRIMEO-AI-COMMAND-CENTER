import type { ToolExecutionMode, ToolJournal, ToolJournalEntry } from "./types";

export interface MemoryJournalRow extends ToolJournalEntry {
  id: number;
  mode: ToolExecutionMode;
  status: string;
  summary?: string | undefined;
  error?: string | undefined;
  approvalId?: string | undefined;
  durationMs?: number | undefined;
  at: number;
}

export interface MemoryJournalOptions {
  /** Limites par capacité (appels réels par minute / par heure) ; défaut : 30 / 300. */
  limits?: Record<string, { perMinute: number; perHour: number; enabled?: boolean }>;
  now?: () => number;
}

/**
 * Journal en mémoire, de même contrat que celui de la base : limites de fréquence, interrupteur et
 * trace de chaque appel. Sert aux tests et aux simulations hors base.
 */
export function createMemoryToolJournal(options: MemoryJournalOptions = {}): ToolJournal & {
  rows: MemoryJournalRow[];
} {
  const rows: MemoryJournalRow[] = [];
  const now = options.now ?? Date.now;
  let seq = 0;
  return {
    rows,
    async begin(entry) {
      const limit = options.limits?.[entry.capability] ?? { perMinute: 30, perHour: 300 };
      const row: MemoryJournalRow = { ...entry, id: ++seq, status: "started", at: now() };
      if (limit.enabled === false) {
        rows.push({ ...row, status: "denied", error: "Outil désactivé par le PDG." });
        return { allowed: false, id: row.id, reason: "Cet outil est désactivé pour le moment." };
      }
      if (entry.mode === "real") {
        const recent = rows.filter(
          (r) =>
            r.agentId === entry.agentId &&
            r.capability === entry.capability &&
            r.mode === "real" &&
            r.status !== "denied" &&
            r.status !== "rate_limited",
        );
        const minute = recent.filter((r) => r.at > now() - 60_000).length;
        const hour = recent.filter((r) => r.at > now() - 3_600_000).length;
        if (minute >= limit.perMinute || hour >= limit.perHour) {
          rows.push({ ...row, status: "rate_limited", error: "Limite de fréquence atteinte." });
          return {
            allowed: false,
            id: row.id,
            reason: `Trop d'appels à « ${entry.tool} » : limite de ${limit.perMinute} par minute et ${limit.perHour} par heure. Réessaie plus tard.`,
          };
        }
      }
      rows.push(row);
      return { allowed: true, id: row.id };
    },
    async finish(id, result) {
      const row = rows.find((r) => r.id === id);
      if (!row || row.status !== "started") return;
      row.status = result.status;
      row.summary = result.summary;
      row.error = result.error;
      row.approvalId = result.approvalId;
      row.durationMs = result.durationMs;
    },
    async denied(entry) {
      rows.push({
        ...entry,
        id: ++seq,
        mode: "real",
        status: entry.status,
        error: entry.message,
        at: now(),
      });
    },
  };
}
