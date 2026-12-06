import type { TypedSupabaseClient } from "./clients";
import { callRpc } from "./agent-runtime";

export interface PendingKnowledgeSource {
  source_type: "conversation" | "mission" | "decision" | "document" | "memory";
  source_id: string;
  title: string;
  agent_ids: string[];
  source_hash: string;
  /** Texte déjà disponible côté base (nul pour un document : à lire dans le stockage). */
  text: string | null;
  file_id: string | null;
  mime: string | null;
}

export interface KnowledgeIndexStore {
  pending(limit: number): Promise<PendingKnowledgeSource[]>;
  replace(input: {
    sourceType: string;
    sourceId: string;
    hash: string;
    title: string;
    agentIds: string[];
    chunks: { index: number; content: string; embedding: string }[];
  }): Promise<number>;
  prune(): Promise<number>;
  stats(): Promise<{
    sources: number;
    chunks: number;
    lastIndexedAt: string | null;
    byType: Record<string, number>;
  }>;
  search(input: {
    agentId: string | null;
    query: string;
    embedding: string;
    limit: number;
  }): Promise<
    {
      id: number;
      sourceType: string;
      sourceId: string;
      title: string;
      content: string;
      score: number;
      vectorScore?: number;
      textScore?: number;
    }[]
  >;
}

/** Index de la mémoire longue durée (fonctions SQL `knowledge_*`, voir la migration P58). */
export function createKnowledgeIndexStore(client: TypedSupabaseClient): KnowledgeIndexStore {
  return {
    pending: async (limit) =>
      callRpc<PendingKnowledgeSource[]>(client, "knowledge_pending", { p_limit: limit }),
    replace: async (input) =>
      callRpc<number>(client, "knowledge_replace", {
        p_source_type: input.sourceType,
        p_source_id: input.sourceId,
        p_hash: input.hash,
        p_title: input.title,
        p_agent_ids: input.agentIds,
        p_chunks: input.chunks,
      }),
    prune: async () => callRpc<number>(client, "knowledge_prune"),
    stats: async () => callRpc(client, "knowledge_stats"),
    search: async (input) =>
      callRpc(client, "knowledge_search", {
        p_agent_id: input.agentId,
        p_query: input.query,
        p_embedding: input.embedding,
        p_limit: input.limit,
        p_types: null,
      }),
  };
}
