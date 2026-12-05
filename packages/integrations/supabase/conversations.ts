import type {
  ChatMessage,
  ConversationDetail,
  ConversationKind,
  ConversationListQuery,
  ConversationPage,
  ConversationSearchHit,
  ConversationSearchQuery,
  ConversationSummary,
  Participant,
  RoomCreate,
  TeamMissionRequest,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { NotFoundError } from "./errors";
import { unwrap } from "./query";
import { parseAttachments } from "./agent-runtime";

/**
 * Conversations : liste, recherche, détail, titre, archivage, salles partagées (groupes, réunions,
 * missions multi-directeurs). Les lectures passent par la RLS ; les écritures par des fonctions
 * SECURITY DEFINER qui exigent `agents.invoke` (migration 2600).
 */
export interface ConversationStore {
  list(
    query: Omit<ConversationListQuery, "pinned"> & { pinned?: boolean | undefined },
  ): Promise<ConversationPage>;
  search(query: ConversationSearchQuery): Promise<ConversationSearchHit[]>;
  get(id: string, messageLimit?: number): Promise<ConversationDetail | null>;
  summary(id: string): Promise<ConversationSummary | null>;
  update(id: string, change: { title?: string; status?: "open" | "archived" }): Promise<void>;
  /** Épingle / désépingle et/ou classe dans un dossier (`folderId: null` retire du dossier). */
  organize(id: string, change: { pinned?: boolean; folderId?: string | null }): Promise<void>;
  /**
   * Remplace (sans rien supprimer) le message ciblé et ceux qui le suivent. `expect` : nature de
   * l'expéditeur attendue (`user` pour une édition). Retourne le nombre de messages remplacés.
   */
  rewind(id: string, fromMessageId: string, expect?: "user" | "agent"): Promise<number>;
  createRoom(input: RoomCreate): Promise<string>;
  setParticipants(id: string, agentIds: string[]): Promise<void>;
  /** Directeur pilote d'une mission (rôle `lead`), s'il y en a un. */
  missionLead(missionId: string): Promise<string | null>;
  createTeamMission(
    input: Omit<TeamMissionRequest, "leadAgentId" | "priority" | "title"> & {
      title: string;
      leadAgentId: string;
      priority: "low" | "normal" | "high" | "critical";
    },
  ): Promise<{ missionId: string; reference: string; conversationId: string }>;
}

const CONVERSATION_COLUMNS =
  "id, kind, title, title_source, status, mission_id, last_message_at, created_at, archived_at, pinned_at, folder_id, " +
  "conversation_participants(left_at, agent_id, agents:agent_id(id, slug, display_name, title, status, departments(name)))";

const iso = (value: string | null): string | null => (value ? new Date(value).toISOString() : null);

interface ParticipantRow {
  left_at: string | null;
  agent_id: string | null;
  agents: {
    id: string;
    slug: string;
    display_name: string;
    title: string;
    status: string;
    departments: { name: string } | null;
  } | null;
}

interface ConversationRow {
  id: string;
  kind: ConversationKind;
  title: string | null;
  title_source: string;
  status: "open" | "archived";
  mission_id: string | null;
  last_message_at: string | null;
  created_at: string;
  archived_at: string | null;
  pinned_at: string | null;
  folder_id: string | null;
  conversation_participants: ParticipantRow[];
}

function toParticipants(rows: ParticipantRow[]): Participant[] {
  return rows.flatMap((row) =>
    row.agents && row.left_at === null
      ? [
          {
            agentId: row.agents.id,
            slug: row.agents.slug,
            displayName: row.agents.display_name,
            title: row.agents.title,
            departmentName: row.agents.departments?.name ?? null,
            active: row.agents.status === "active",
          },
        ]
      : [],
  );
}

function toSummary(row: ConversationRow): ConversationSummary {
  const source = row.title_source;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    titleSource: source === "generated" || source === "manual" ? source : "fallback",
    status: row.status,
    missionId: row.mission_id,
    lastMessageAt: iso(row.last_message_at),
    createdAt: new Date(row.created_at).toISOString(),
    archivedAt: iso(row.archived_at),
    pinnedAt: iso(row.pinned_at),
    folderId: row.folder_id,
    participants: toParticipants(row.conversation_participants ?? []),
  };
}

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;

function toChatMessage(row: {
  id: string;
  sender_type: "user" | "agent" | "system" | "integration";
  sender_agent_id: string | null;
  content: string;
  created_at: string;
  reply_to_message_id: string | null;
  attachments: unknown;
  metadata: unknown;
  agents: { display_name: string } | null;
}): ChatMessage {
  const meta =
    typeof row.metadata === "object" && row.metadata !== null
      ? (row.metadata as Record<string, unknown>)
      : {};
  const usage =
    typeof meta.usage === "object" && meta.usage !== null
      ? (meta.usage as Record<string, unknown>)
      : {};
  const isAgent = row.sender_type === "agent";
  return {
    id: row.id,
    senderType: row.sender_type,
    senderAgentId: row.sender_agent_id,
    senderName: row.agents?.display_name ?? null,
    content: row.content,
    createdAt: new Date(row.created_at).toISOString(),
    replyToId: row.reply_to_message_id,
    attachments: parseAttachments(row.attachments),
    model: isAgent && typeof meta.model === "string" ? meta.model : null,
    inputTokens: isAgent ? num(usage.inputTokens) : null,
    outputTokens: isAgent ? num(usage.outputTokens) : null,
    durationMs: isAgent ? num(meta.durationMs) : null,
    toolCalls: Array.isArray(meta.toolCalls) ? (meta.toolCalls as ChatMessage["toolCalls"]) : [],
    kind: typeof meta.kind === "string" ? meta.kind : null,
  };
}

export function createConversationStore(client: TypedSupabaseClient): ConversationStore {
  const loadSummary = async (id: string): Promise<ConversationSummary | null> => {
    const row = unwrap(
      await client.from("conversations").select(CONVERSATION_COLUMNS).eq("id", id).maybeSingle(),
    ) as unknown as ConversationRow | null;
    return row ? toSummary(row) : null;
  };

  return {
    async list(query) {
      const limit = Number(query.limit ?? 30);
      let request = client.from("conversations").select(CONVERSATION_COLUMNS);
      const status = query.status ?? "open";
      if (status !== "all") request = request.eq("status", status);
      if (query.kind) request = request.eq("kind", query.kind);
      if (query.before) request = request.lt("last_message_at", query.before);
      if (query.folderId) request = request.eq("folder_id", query.folderId);
      if (query.pinned === true) request = request.not("pinned_at", "is", null);
      if (query.pinned === false) request = request.is("pinned_at", null);
      if (query.agentId) {
        const ids = unwrap(
          await client
            .from("conversation_participants")
            .select("conversation_id")
            .eq("agent_id", query.agentId),
        );
        const list = (ids ?? []).map((row) => row.conversation_id);
        if (list.length === 0) return { items: [], nextBefore: null };
        request = request.in("id", list);
      }
      const rows = unwrap(
        await request
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(limit + 1),
      ) as unknown as ConversationRow[] | null;
      const page = (rows ?? []).slice(0, limit).map(toSummary);
      const hasMore = (rows ?? []).length > limit;
      const last = page[page.length - 1];
      return { items: page, nextBefore: hasMore && last ? last.lastMessageAt : null };
    },

    async search(query) {
      const rows = unwrap(
        await client.rpc("search_conversations", {
          p_query: query.q,
          // « all » : null côté SQL (aucun filtre) ; le type généré ignore le null.
          p_status: (query.status === "all" ? null : (query.status ?? "open")) as unknown as string,
          ...(query.kind ? { p_kind: query.kind } : {}),
          ...(query.agentId ? { p_agent_id: query.agentId } : {}),
          p_limit: Number(query.limit ?? 20),
        }),
      );
      return (rows ?? []).map((row) => ({
        conversationId: row.conversation_id,
        title: row.title,
        kind: row.kind as ConversationKind,
        status: row.status as "open" | "archived",
        lastMessageAt: iso(row.last_message_at),
        messageId: row.message_id,
        snippet: row.snippet,
      }));
    },

    async get(id, messageLimit = 200) {
      const conversation = await loadSummary(id);
      if (!conversation) return null;
      const rows = unwrap(
        await client
          .from("messages")
          .select(
            "id, sender_type, sender_agent_id, content, created_at, reply_to_message_id, attachments, metadata, agents:sender_agent_id(display_name)",
          )
          .eq("conversation_id", id)
          .is("superseded_at", null)
          .order("created_at", { ascending: false })
          .limit(messageLimit),
      );
      let missionReference: string | null = null;
      if (conversation.missionId) {
        const mission = unwrap(
          await client
            .from("missions")
            .select("reference")
            .eq("id", conversation.missionId)
            .maybeSingle(),
        );
        missionReference = mission?.reference ?? null;
      }
      return {
        conversation,
        messages: (rows ?? []).map(toChatMessage).reverse(),
        missionReference,
      };
    },

    summary: loadSummary,

    async update(id, change) {
      const existing = await loadSummary(id);
      if (!existing) throw new NotFoundError("Conversation");
      unwrap(
        await client.rpc("conversation_update", {
          p_id: id,
          ...(change.title !== undefined ? { p_title: change.title } : {}),
          ...(change.status !== undefined ? { p_status: change.status } : {}),
        }),
      );
    },

    async organize(id, change) {
      const existing = await loadSummary(id);
      if (!existing) throw new NotFoundError("Conversation");
      unwrap(
        await client.rpc("conversation_organize", {
          p_id: id,
          ...(change.pinned !== undefined ? { p_pinned: change.pinned } : {}),
          ...(typeof change.folderId === "string" ? { p_folder_id: change.folderId } : {}),
          ...(change.folderId === null ? { p_clear_folder: true } : {}),
        }),
      );
    },

    async rewind(id, fromMessageId, expect) {
      const count = unwrap(
        await client.rpc("conversation_rewind", {
          p_conversation_id: id,
          p_from_message_id: fromMessageId,
          ...(expect ? { p_expect_sender: expect } : {}),
        }),
      );
      return Number(count ?? 0);
    },

    async createRoom(input) {
      const id = unwrap(
        await client.rpc("agent_start_room", {
          p_kind: input.kind,
          p_title: input.title ?? "",
          p_agent_ids: input.agentIds,
        }),
      );
      return id as string;
    },

    async setParticipants(id, agentIds) {
      unwrap(
        await client.rpc("conversation_set_participants", { p_id: id, p_agent_ids: agentIds }),
      );
    },

    async missionLead(missionId) {
      const row = unwrap(
        await client
          .from("mission_assignments")
          .select("agent_id")
          .eq("mission_id", missionId)
          .eq("role", "lead")
          .limit(1)
          .maybeSingle(),
      );
      return row?.agent_id ?? null;
    },

    async createTeamMission(input) {
      const rows = unwrap(
        await client.rpc("agent_create_team_mission", {
          p_lead_agent_id: input.leadAgentId,
          p_agent_ids: input.agentIds,
          p_title: input.title,
          p_description: input.message as string,
          p_priority: input.priority,
        }),
      );
      const row = rows?.[0];
      if (!row) throw new NotFoundError("Mission");
      return {
        missionId: row.mission_id,
        reference: row.reference,
        conversationId: row.conversation_id,
      };
    },
  };
}
