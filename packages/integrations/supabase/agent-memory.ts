import {
  PINNED_IMPORTANCE,
  type MemoryCreate,
  type MemoryEntry,
  type MemoryListQuery,
  type MemoryStats,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Database } from "./database.types";
import { DatabaseError } from "./errors";
import { unwrap } from "./query";

export interface SummaryDraft {
  content: string;
  sourceIds: string[];
  coversFrom: string;
  coversTo: string;
  importance: number;
}

/** Mémoire opérationnelle d'un agent (sous RLS : lecture `agents.read`, écriture `agents.manage`). */
export interface AgentMemoryStore {
  list(agentId: string, query: MemoryListQuery): Promise<MemoryEntry[]>;
  /** Contexte vivant : entrées et résumés pas encore absorbés, du plus récent au plus ancien. */
  listLive(agentId: string): Promise<MemoryEntry[]>;
  stats(agentId: string): Promise<MemoryStats>;
  add(agentId: string, input: MemoryCreate): Promise<MemoryEntry>;
  /**
   * Supprime une entrée. Supprimer un résumé ramène ses sources dans le contexte vivant
   * (la base remet `summarized_into` à null) : la compaction est donc réversible.
   */
  remove(agentId: string, memoryId: string): Promise<boolean>;
  /** Crée le résumé puis y rattache les sources ; si le rattachement échoue, le résumé est retiré. */
  applySummary(agentId: string, draft: SummaryDraft): Promise<MemoryEntry>;
}

type Row = Database["public"]["Tables"]["agent_memories"]["Row"];
const COLUMNS =
  "id, agent_id, kind, scope, content, importance, source, created_at, summarized_into, covers_from, covers_to, source_count";
const LIVE_CAP = 1000;

const iso = (value: string): string => new Date(value).toISOString();

function toEntry(row: Row): MemoryEntry {
  return {
    id: row.id,
    agentId: row.agent_id,
    kind: row.kind,
    scope: row.scope,
    content: row.content,
    importance: Math.min(5, Math.max(1, row.importance)),
    source: row.source,
    createdAt: iso(row.created_at),
    summarizedInto: row.summarized_into,
    coversFrom: row.covers_from ? iso(row.covers_from) : null,
    coversTo: row.covers_to ? iso(row.covers_to) : null,
    sourceCount: row.source_count,
  };
}

export function createAgentMemoryStore(client: TypedSupabaseClient): AgentMemoryStore {
  const store: AgentMemoryStore = {
    async list(agentId, query) {
      let request = client
        .from("agent_memories")
        .select(COLUMNS)
        .eq("agent_id", agentId)
        .order("created_at", { ascending: false })
        .limit(query.limit);
      if (query.view === "live") request = request.is("summarized_into", null);
      if (query.view === "archived") request = request.not("summarized_into", "is", null);
      if (query.kind) request = request.eq("kind", query.kind);
      return (unwrap(await request) ?? []).map((row) => toEntry(row as Row));
    },

    async listLive(agentId) {
      const rows = unwrap(
        await client
          .from("agent_memories")
          .select(COLUMNS)
          .eq("agent_id", agentId)
          .is("summarized_into", null)
          .order("created_at", { ascending: false })
          .limit(LIVE_CAP),
      );
      return (rows ?? []).map((row) => toEntry(row as Row));
    },

    async stats(agentId) {
      const live = await store.listLive(agentId);
      const archivedResult = await client
        .from("agent_memories")
        .select("id", { count: "exact", head: true })
        .eq("agent_id", agentId)
        .not("summarized_into", "is", null);
      if (archivedResult.error) throw new DatabaseError(archivedResult.error);
      const archived = archivedResult.count ?? 0;
      return {
        live: live.filter((entry) => entry.kind !== "summary").length,
        summaries: live.filter((entry) => entry.kind === "summary").length,
        archived,
        liveTokens: live.reduce((sum, entry) => sum + estimateEntryTokens(entry.content), 0),
      };
    },

    async add(agentId, input) {
      const row = unwrap(
        await client
          .from("agent_memories")
          .insert({
            agent_id: agentId,
            kind: input.kind,
            scope: input.importance >= PINNED_IMPORTANCE ? "long_term" : "working",
            content: input.content,
            importance: input.importance,
            source: "manual",
          })
          .select(COLUMNS)
          .single(),
      );
      if (!row) throw new DatabaseError({ message: "Entrée introuvable après création." });
      return toEntry(row as Row);
    },

    async remove(agentId, memoryId) {
      const rows = unwrap(
        await client
          .from("agent_memories")
          .delete()
          .eq("id", memoryId)
          .eq("agent_id", agentId)
          .select("id"),
      );
      return (rows ?? []).length > 0;
    },

    async applySummary(agentId, draft) {
      const inserted = unwrap(
        await client
          .from("agent_memories")
          .insert({
            agent_id: agentId,
            kind: "summary",
            scope: "long_term",
            content: draft.content,
            importance: draft.importance,
            source: "compaction",
            covers_from: draft.coversFrom,
            covers_to: draft.coversTo,
            source_count: draft.sourceIds.length,
          })
          .select(COLUMNS)
          .single(),
      );
      if (!inserted) throw new DatabaseError({ message: "Résumé introuvable après création." });
      const summary = toEntry(inserted as Row);
      const attach = await client
        .from("agent_memories")
        .update({ summarized_into: summary.id })
        .eq("agent_id", agentId)
        .in("id", draft.sourceIds)
        .is("summarized_into", null)
        .select("id");
      if (attach.error || (attach.data ?? []).length !== draft.sourceIds.length) {
        // Rattachement incomplet (ou concurrent) : on défait tout, la mémoire reste cohérente.
        await client.from("agent_memories").delete().eq("id", summary.id);
        throw new DatabaseError(
          attach.error ?? { message: "Compaction concurrente détectée : réessayez." },
        );
      }
      return summary;
    },
  };
  return store;
}

/** Estimation volontairement prudente (le français pèse environ 3,5 caractères par jeton). */
export function estimateEntryTokens(text: string): number {
  return Math.ceil(text.length / 3.5) + 4;
}
