import type {
  ConversationFolder,
  ConversationKind,
  FolderCreate,
  FolderUpdate,
  MessageSearchHit,
  MessageSearchQuery,
  MessageSearchResult,
  MessageTemplate,
  MessageTemplateCreate,
  MessageTemplateUpdate,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { NotFoundError } from "./errors";
import { unwrap } from "./query";

/**
 * Espace de travail du PDG : recherche avancée dans les messages, dossiers de conversations et
 * modèles de messages. Dossiers et modèles sont personnels (RLS propriétaire, aucune clé de service).
 */
export interface WorkspaceStore {
  searchMessages(query: MessageSearchQuery): Promise<MessageSearchResult>;
  listFolders(): Promise<ConversationFolder[]>;
  createFolder(input: FolderCreate): Promise<ConversationFolder>;
  updateFolder(id: string, change: FolderUpdate): Promise<ConversationFolder>;
  deleteFolder(id: string): Promise<void>;
  listTemplates(): Promise<MessageTemplate[]>;
  createTemplate(input: MessageTemplateCreate): Promise<MessageTemplate>;
  updateTemplate(id: string, change: MessageTemplateUpdate): Promise<MessageTemplate>;
  deleteTemplate(id: string): Promise<void>;
}

const iso = (value: string): string => new Date(value).toISOString();

interface FolderRow {
  id: string;
  name: string;
  color: string;
  position: number;
}

interface TemplateRow {
  id: string;
  title: string;
  body: string;
  category: string;
  shortcut: string | null;
  created_at: string;
  updated_at: string;
}

const toTemplate = (row: TemplateRow): MessageTemplate => ({
  id: row.id,
  title: row.title,
  body: row.body,
  category: row.category as MessageTemplate["category"],
  shortcut: row.shortcut,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const TEMPLATE_COLUMNS = "id, title, body, category, shortcut, created_at, updated_at";
const FOLDER_COLUMNS = "id, name, color, position";

export function createWorkspaceStore(client: TypedSupabaseClient): WorkspaceStore {
  const toFolder = (row: FolderRow, count: number): ConversationFolder => ({
    id: row.id,
    name: row.name,
    color: row.color as ConversationFolder["color"],
    position: row.position,
    conversationCount: count,
  });

  const countIn = async (folderId: string): Promise<number> => {
    const { count, error } = await client
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("folder_id", folderId);
    if (error) throw new Error(error.message);
    return count ?? 0;
  };

  return {
    async searchMessages(query) {
      const rows = unwrap(
        await client.rpc("search_messages", {
          ...(query.q ? { p_query: query.q } : {}),
          ...(query.agentId ? { p_agent_id: query.agentId } : {}),
          ...(query.from ? { p_from: query.from } : {}),
          ...(query.to ? { p_to: query.to } : {}),
          ...(query.type ? { p_type: query.type } : {}),
          p_sort: query.sort ?? "relevance",
          ...(query.status && query.status !== "all" ? { p_status: query.status } : {}),
          p_limit: Number(query.limit ?? 20),
          p_offset: Number(query.offset ?? 0),
        }),
      );
      const list = rows ?? [];
      const items: MessageSearchHit[] = list.map((row) => ({
        messageId: row.message_id,
        conversationId: row.conversation_id,
        conversationTitle: row.conversation_title,
        conversationKind: row.conversation_kind as ConversationKind,
        conversationStatus: row.conversation_status as "open" | "archived",
        senderType: row.sender_type as "user" | "agent",
        senderAgentId: row.sender_agent_id,
        senderName: row.sender_name,
        messageKind: row.message_kind,
        messageType: row.message_type as MessageSearchHit["messageType"],
        content: row.content,
        snippet: row.snippet,
        createdAt: iso(row.created_at),
        rank: Number(row.rank),
      }));
      return { items, total: Number(list[0]?.total_count ?? 0) };
    },

    async listFolders() {
      const rows = unwrap(
        await client
          .from("conversation_folders")
          .select(FOLDER_COLUMNS)
          .order("position", { ascending: true })
          .order("name", { ascending: true }),
      );
      const filed = unwrap(
        await client.from("conversations").select("folder_id").not("folder_id", "is", null),
      );
      const counts = new Map<string, number>();
      for (const row of filed ?? []) {
        if (row.folder_id) counts.set(row.folder_id, (counts.get(row.folder_id) ?? 0) + 1);
      }
      return (rows ?? []).map((row) => toFolder(row, counts.get(row.id) ?? 0));
    },

    async createFolder(input) {
      const row = unwrap(
        await client
          .from("conversation_folders")
          .insert({ name: input.name, color: input.color ?? "blue" })
          .select(FOLDER_COLUMNS)
          .maybeSingle(),
      );
      if (!row) throw new NotFoundError("Dossier");
      return toFolder(row, 0);
    },

    async updateFolder(id, change) {
      const row = unwrap(
        await client
          .from("conversation_folders")
          .update({
            ...(change.name !== undefined ? { name: change.name } : {}),
            ...(change.color !== undefined ? { color: change.color } : {}),
            ...(change.position !== undefined ? { position: change.position } : {}),
          })
          .eq("id", id)
          .select(FOLDER_COLUMNS)
          .maybeSingle(),
      );
      if (!row) throw new NotFoundError("Dossier");
      return toFolder(row, await countIn(id));
    },

    async deleteFolder(id) {
      const rows = unwrap(
        await client.from("conversation_folders").delete().eq("id", id).select("id"),
      );
      if (!rows || rows.length === 0) throw new NotFoundError("Dossier");
    },

    async listTemplates() {
      const rows = unwrap(
        await client
          .from("message_templates")
          .select(TEMPLATE_COLUMNS)
          .order("title", { ascending: true }),
      );
      return (rows ?? []).map(toTemplate);
    },

    async createTemplate(input) {
      const row = unwrap(
        await client
          .from("message_templates")
          .insert({
            title: input.title,
            body: input.body,
            category: input.category ?? "general",
            ...(input.shortcut ? { shortcut: input.shortcut } : {}),
          })
          .select(TEMPLATE_COLUMNS)
          .maybeSingle(),
      );
      if (!row) throw new NotFoundError("Modèle");
      return toTemplate(row);
    },

    async updateTemplate(id, change) {
      const row = unwrap(
        await client
          .from("message_templates")
          .update({
            ...(change.title !== undefined ? { title: change.title } : {}),
            ...(change.body !== undefined ? { body: change.body } : {}),
            ...(change.category !== undefined ? { category: change.category } : {}),
            ...(change.shortcut !== undefined ? { shortcut: change.shortcut } : {}),
          })
          .eq("id", id)
          .select(TEMPLATE_COLUMNS)
          .maybeSingle(),
      );
      if (!row) throw new NotFoundError("Modèle");
      return toTemplate(row);
    },

    async deleteTemplate(id) {
      const rows = unwrap(
        await client.from("message_templates").delete().eq("id", id).select("id"),
      );
      if (!rows || rows.length === 0) throw new NotFoundError("Modèle");
    },
  };
}
