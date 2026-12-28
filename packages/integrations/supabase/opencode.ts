import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AppError,
  opencodeSnapshotSchema,
  type ConnectorCommand,
  type OpenCodeAgent,
  type OpenCodeAgentRole,
  type OpenCodeConnector,
  type OpenCodeMessage,
  type OpenCodeOverview,
  type OpenCodePermissionRequest,
  type OpenCodeSnapshot,
  type OpenCodeThread,
  type OpenCodeThreadDetail,
  type OpenCodePermissionDecisionValue,
  type TeamDecisionSummary,
  type TeamRequest,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { flagStalledMissions, recordMissionExecutionResult } from "./mission-link";
import { unwrap } from "./query";

/**
 * Primeo Link — accès Supabase du pont OpenCode. Toutes les requêtes passent par le client de
 * SERVICE (l'API a déjà vérifié l'utilisateur et ses permissions) ; les tables sont invisibles
 * aux rôles anon/authenticated (RLS sans politique).
 */

export const CONNECTOR_ONLINE_MS = 75_000;
export const HEARTBEAT_SECONDS = 20;
export const POLL_SECONDS = 3;
export const SYNC_SECONDS = 45;

type Db = SupabaseClient;

interface ConnectorRow {
  id: string;
  name: string;
  version: string | null;
  last_seen_at: string | null;
  metadata: Record<string, unknown> | null;
}
interface AgentRow {
  id: string;
  opencode_id: string;
  name: string;
  display_name: string;
  description: string | null;
  role: OpenCodeAgentRole;
  direction: string | null;
  mode: string | null;
  model_provider: string | null;
  model_name: string | null;
  color: string | null;
  sort_order: number;
  is_primary: boolean;
  metadata: Record<string, unknown> | null;
  synced_at: string;
}
interface ThreadRow {
  id: string;
  agent_id: string;
  title: string;
  opencode_session_id: string | null;
  directory: string | null;
  created_at: string;
  updated_at: string;
  last_message_at: string | null;
}
interface MessageRow {
  id: string;
  thread_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  status: "queued" | "sent" | "streaming" | "done" | "error";
  opencode_message_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}
interface CommandRow {
  id: string;
  kind: ConnectorCommand["kind"];
  payload: Record<string, unknown> | null;
  status: "queued" | "claimed" | "done" | "error";
  created_at: string;
  connector_id: string | null;
}
interface PermissionRow {
  id: string;
  request_id: string;
  session_id: string;
  thread_id: string | null;
  agent_opencode_id: string | null;
  action: string;
  resources: unknown;
  message: string | null;
  status: "pending" | "approved" | "rejected" | "expired";
  decided_at: string | null;
  created_at: string;
}
interface RequestRow {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  priority: string | null;
  status: "pending" | "approved" | "refused";
  source_file: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}
interface DecisionRow {
  id: string;
  request_id: string;
  decision: "approved" | "refused";
  comment: string | null;
  file_name: string;
  file_path: string | null;
  status: "queued" | "written" | "error";
  error: string | null;
  created_at: string;
  written_at: string | null;
}
interface SnapshotRow {
  kind: string;
  payload: Record<string, unknown> | null;
  synced_at: string;
}

const nowIso = () => new Date().toISOString();
const emptySnapshot = (): OpenCodeSnapshot => ({
  generatedAt: null,
  missions: [],
  reports: { count: 0, recent: [] },
  syntheses: { count: 0, items: [] },
  journal: { lines: 0, lastEntryAt: null },
  automations: [],
  mcp: [],
  decisions: { count: 0, latest: null },
});

export function hashConnectorToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

const toConnector = (row: ConnectorRow): OpenCodeConnector => ({
  id: row.id,
  name: row.name,
  version: row.version,
  lastSeenAt: row.last_seen_at,
  online:
    row.last_seen_at !== null &&
    Date.now() - new Date(row.last_seen_at).getTime() < CONNECTOR_ONLINE_MS,
  metadata: row.metadata ?? {},
});

const toAgent = (row: AgentRow): OpenCodeAgent => ({
  id: row.id,
  opencodeId: row.opencode_id,
  name: row.name,
  displayName: row.display_name,
  description: row.description,
  role: row.role,
  direction: row.direction,
  mode: row.mode,
  modelProvider: row.model_provider,
  modelName: row.model_name,
  color: row.color,
  sortOrder: row.sort_order,
  isPrimary: row.is_primary,
  metadata: row.metadata ?? {},
  syncedAt: row.synced_at,
});

const toThread = (row: ThreadRow, agent: AgentRow): OpenCodeThread => ({
  id: row.id,
  agentId: row.agent_id,
  agentOpenCodeId: agent.opencode_id,
  agentDisplayName: agent.display_name,
  agentRole: agent.role,
  agentDirection: agent.direction,
  title: row.title,
  opencodeSessionId: row.opencode_session_id,
  directory: row.directory,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  lastMessageAt: row.last_message_at,
});

const toMessage = (row: MessageRow): OpenCodeMessage => ({
  id: row.id,
  threadId: row.thread_id,
  role: row.role,
  content: row.content,
  status: row.status,
  opencodeMessageId: row.opencode_message_id,
  metadata: row.metadata ?? {},
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toPermission = (row: PermissionRow): OpenCodePermissionRequest => ({
  id: row.id,
  requestId: row.request_id,
  sessionId: row.session_id,
  threadId: row.thread_id,
  agentOpenCodeId: row.agent_opencode_id,
  agentDisplayName: null,
  action: row.action,
  resources: Array.isArray(row.resources)
    ? row.resources.filter((item): item is string => typeof item === "string")
    : [],
  message: row.message,
  status: row.status,
  createdAt: row.created_at,
  decidedAt: row.decided_at,
});

const toDecision = (row: DecisionRow): TeamDecisionSummary => ({
  id: row.id,
  decision: row.decision,
  comment: row.comment,
  fileName: row.file_name,
  filePath: row.file_path,
  status: row.status,
  error: row.error,
  createdAt: row.created_at,
  writtenAt: row.written_at,
});

function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 90);
  return slug.length > 0 ? slug : "demande";
}

function decisionMarkdown(input: {
  request: RequestRow;
  decision: "approved" | "refused";
  comment: string | null;
  decidedAt: string;
}): string {
  const label = input.decision === "approved" ? "APPROUVÉE" : "REFUSÉE";
  return [
    `# Décision du fondateur — ${input.request.title}`,
    "",
    `- **Date** : ${input.decidedAt}`,
    `- **Demande** : \`${input.request.id}\``,
    `- **Décision** : ${label}`,
    `- **Commentaire** : ${input.comment?.trim() ? input.comment.trim() : "—"}`,
    "",
    "## Demande",
    "",
    input.request.description?.trim() || "_Aucune description fournie._",
    "",
    "---",
    "",
    "_Décision enregistrée depuis PRIMEO AI COMMAND CENTER via Primeo Link. Trace partagée dans_",
    "`workspace/90-partage/decisions/` _; elle ne remplace pas une décision N1 exacte dans_",
    "`workspace/99-validations/decisions/` _lorsqu'une telle décision est exigée._",
    "",
  ].join("\n");
}

export interface ConnectorIdentity {
  id: string;
  name: string;
}

export interface OpenCodeStore {
  // --- Fondateur
  overview(): Promise<OpenCodeOverview>;
  listAgents(): Promise<OpenCodeAgent[]>;
  listThreads(): Promise<OpenCodeThread[]>;
  ensureThread(agentId: string): Promise<OpenCodeThread>;
  threadDetail(threadId: string): Promise<OpenCodeThreadDetail>;
  sendMessage(
    threadId: string,
    content: string,
    options?: {
      missionId?: string | undefined;
      missionReference?: string | undefined;
    },
  ): Promise<{ thread: OpenCodeThread; message: OpenCodeMessage }>;
  interruptThread(threadId: string): Promise<void>;
  listPermissions(): Promise<OpenCodePermissionRequest[]>;
  decidePermission(
    permissionId: string,
    decision: OpenCodePermissionDecisionValue,
    message?: string,
  ): Promise<void>;
  listRequests(): Promise<TeamRequest[]>;
  decideRequest(
    requestId: string,
    decision: "approved" | "refused",
    comment: string | undefined,
    decidedBy: string | undefined,
  ): Promise<{ decisionId: string }>;
  enqueueSync(): Promise<void>;
  /** Passe en bloqué les missions en cours sans activité réelle (watchdog). */
  watchdogStalledMissions(): Promise<number>;
  createConnector(name: string): Promise<{ id: string; name: string; token: string }>;

  // --- Connecteur (authentifié par jeton)
  authenticateConnector(token: string): Promise<ConnectorIdentity | null>;
  heartbeat(
    connectorId: string,
    input: { version?: string | undefined; metadata?: Record<string, unknown> | undefined },
  ): Promise<{ name: string }>;
  claimCommands(connectorId: string, limit?: number | undefined): Promise<ConnectorCommand[]>;
  completeCommand(
    connectorId: string,
    commandId: string,
    input: { status: "done" | "error"; result?: Record<string, unknown>; error?: string },
  ): Promise<void>;
  syncAgents(input: {
    agents: Array<{
      opencodeId: string;
      name: string;
      displayName: string;
      description?: string | null | undefined;
      role: OpenCodeAgentRole;
      direction?: string | null | undefined;
      mode?: string | null | undefined;
      modelProvider?: string | null | undefined;
      modelName?: string | null | undefined;
      color?: string | null | undefined;
      sortOrder?: number | undefined;
      isPrimary?: boolean | undefined;
      metadata?: Record<string, unknown> | undefined;
    }>;
    snapshot: OpenCodeSnapshot;
  }): Promise<number>;
  syncRequests(
    requests: Array<{
      id: string;
      title: string;
      description?: string | null | undefined;
      category?: string | null | undefined;
      priority?: string | null | undefined;
      sourceFile?: string | null | undefined;
      metadata?: Record<string, unknown> | undefined;
    }>,
  ): Promise<number>;
  syncPermissions(
    permissions: Array<{
      requestId: string;
      sessionId: string;
      action: string;
      resources: string[];
      message?: string | null | undefined;
      agentOpencodeId?: string | null | undefined;
      metadata?: Record<string, unknown> | undefined;
    }>,
  ): Promise<number>;
  syncMessages(input: {
    threadId: string;
    sessionId?: string | null | undefined;
    messages: Array<{
      id?: string | null | undefined;
      opencodeMessageId?: string | null | undefined;
      role: "user" | "assistant" | "system";
      content: string;
      status: OpenCodeMessage["status"];
      metadata?: Record<string, unknown> | undefined;
    }>;
  }): Promise<string[]>;
  listBoundThreads(): Promise<
    Array<{
      threadId: string;
      sessionId: string;
      agentOpenCodeId: string;
      lastMessageAt: string | null;
    }>
  >;
}

export function createOpenCodeStore(client: TypedSupabaseClient): OpenCodeStore {
  const db = client as unknown as Db;

  async function loadAgent(id: string): Promise<AgentRow | null> {
    const row = unwrap(
      await db.from("opencode_agents").select("*").eq("id", id).maybeSingle(),
    ) as AgentRow | null;
    return row;
  }

  async function loadAgentsMap(): Promise<Map<string, AgentRow>> {
    const rows = unwrap(await db.from("opencode_agents").select("*")) as AgentRow[];
    return new Map(rows.map((row) => [row.id, row]));
  }

  async function loadThreadRow(id: string): Promise<ThreadRow> {
    const row = unwrap(
      await db.from("opencode_threads").select("*").eq("id", id).maybeSingle(),
    ) as ThreadRow | null;
    if (!row) {
      throw new AppError("not_found", `Conversation introuvable : ${id}.`);
    }
    return row;
  }

  async function toThreadWithAgent(row: ThreadRow): Promise<OpenCodeThread> {
    const agent = await loadAgent(row.agent_id);
    if (!agent) {
      throw new AppError("not_found", `Agent introuvable pour la conversation ${row.id}.`);
    }
    return toThread(row, agent);
  }

  interface CountQuery {
    eq(column: string, value: unknown): CountQuery;
  }

  async function count(table: string, filter?: (query: CountQuery) => CountQuery): Promise<number> {
    let query = db.from(table).select("id", { count: "exact", head: true });
    if (filter) query = filter(query as unknown as CountQuery) as unknown as typeof query;
    const result = (await query) as unknown as { count: number | null; error: unknown };
    if (result.error) {
      throw new Error(`Comptage impossible (${table}).`);
    }
    return result.count ?? 0;
  }

  return {
    // ------------------------------------------------------------------ Fondateur
    async overview() {
      const connectorResult = (await db
        .from("opencode_connectors")
        .select("id, name, version, last_seen_at, metadata")
        .order("last_seen_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()) as unknown as { data: unknown; error: unknown };
      if (connectorResult.error) throw new Error("Connecteur illisible.");
      const connectorRow = connectorResult.data as ConnectorRow | null;

      const agentsResult = (await db
        .from("opencode_agents")
        .select("*")
        .order("sort_order", { ascending: true })) as unknown as {
        data: unknown;
        error: unknown;
      };
      if (agentsResult.error) throw new Error("Agents illisibles.");
      const agentRows = (agentsResult.data ?? []) as AgentRow[];

      const snapshotResult = (await db
        .from("opencode_snapshots")
        .select("kind, payload, synced_at")
        .eq("kind", "workspace")
        .maybeSingle()) as unknown as { data: unknown; error: unknown };
      if (snapshotResult.error) throw new Error("Instantané illisible.");
      const snapshotRow = snapshotResult.data as SnapshotRow | null;

      const [threadCount, queuedCount, permissionCount, requestCount] = await Promise.all([
        count("opencode_threads"),
        count("opencode_commands", (query) => query.eq("status", "queued")),
        count("opencode_permission_requests", (query) => query.eq("status", "pending")),
        count("team_requests", (query) => query.eq("status", "pending")),
      ]);

      const parsedSnapshot = snapshotRow
        ? opencodeSnapshotSchema.safeParse(snapshotRow.payload ?? {})
        : null;
      const snapshot = parsedSnapshot?.success ? parsedSnapshot.data : emptySnapshot();
      const agents = agentRows.map(toAgent);
      const activeMissions = snapshot.missions.filter(
        (mission) => !/termin|clôtur|clotur|archiv|annul|refus/i.test(mission.status ?? ""),
      ).length;

      return {
        generatedAt: nowIso(),
        connector: connectorRow ? toConnector(connectorRow) : null,
        counts: {
          agents: agents.length,
          directions: agents.filter((agent) => agent.role === "direction").length,
          operational: agents.filter((agent) => agent.role === "operationnel").length,
          activeThreads: threadCount,
          queuedCommands: queuedCount,
          pendingPermissions: permissionCount,
          pendingRequests: requestCount,
          missionsActive: activeMissions,
          reports: snapshot.reports.count,
          syntheses: snapshot.syntheses.count,
          journalLines: snapshot.journal.lines,
          decisions: snapshot.decisions.count,
        },
        snapshot,
      } satisfies OpenCodeOverview;
    },

    async listAgents() {
      const rows = unwrap(
        await db.from("opencode_agents").select("*").order("sort_order", { ascending: true }),
      ) as AgentRow[];
      return rows.map(toAgent);
    },

    async listThreads() {
      const threadsResult = (await db
        .from("opencode_threads")
        .select("*")
        .order("updated_at", { ascending: false })) as unknown as {
        data: unknown;
        error: { message: string } | null;
      };
      if (threadsResult.error) throw new Error(threadsResult.error.message);
      const [threads, agents] = await Promise.all([
        Promise.resolve((threadsResult.data ?? []) as ThreadRow[]),
        loadAgentsMap(),
      ]);
      const items: OpenCodeThread[] = [];
      for (const thread of threads) {
        const agent = agents.get(thread.agent_id);
        if (agent) items.push(toThread(thread, agent));
      }
      return items;
    },

    async ensureThread(agentId) {
      const agent = await loadAgent(agentId);
      if (!agent) {
        throw new AppError("not_found", `Agent introuvable : ${agentId}.`);
      }
      const existing = unwrap(
        await db.from("opencode_threads").select("*").eq("agent_id", agentId).maybeSingle(),
      ) as ThreadRow | null;
      if (existing) return toThread(existing, agent);
      const inserted = await db
        .from("opencode_threads")
        .insert({ agent_id: agentId, title: `Conversation avec ${agent.display_name}` })
        .select("*")
        .single();
      if (inserted.error) {
        // Course entre deux ouvertures : la contrainte unique désigne la conversation existante.
        const raced = unwrap(
          await db.from("opencode_threads").select("*").eq("agent_id", agentId).maybeSingle(),
        ) as ThreadRow | null;
        if (raced) return toThread(raced, agent);
        throw new Error(inserted.error.message);
      }
      return toThread(inserted.data as ThreadRow, agent);
    },

    async threadDetail(threadId) {
      const threadRow = await loadThreadRow(threadId);
      const thread = await toThreadWithAgent(threadRow);
      const messagesResult = (await db
        .from("opencode_messages")
        .select("*")
        .eq("thread_id", threadId)
        .order("created_at", { ascending: false })
        .limit(200)) as unknown as { data: unknown; error: { message: string } | null };
      if (messagesResult.error) throw new Error(messagesResult.error.message);
      const messageResult = ((messagesResult.data ?? []) as MessageRow[]).reverse();
      const permissionsResult = (await db
        .from("opencode_permission_requests")
        .select("*")
        .eq("thread_id", threadId)
        .eq("status", "pending")
        .order("created_at", { ascending: true })) as unknown as {
        data: unknown;
        error: { message: string } | null;
      };
      if (permissionsResult.error) throw new Error(permissionsResult.error.message);
      const permissionResult = (permissionsResult.data ?? []) as PermissionRow[];
      const agents = await loadAgentsMap();
      const agentNameByOpenCodeId = new Map(
        [...agents.values()].map((agent) => [agent.opencode_id, agent.display_name]),
      );
      return {
        thread,
        messages: messageResult.map(toMessage),
        pendingPermissions: permissionResult.map((row) => ({
          ...toPermission(row),
          agentDisplayName: row.agent_opencode_id
            ? (agentNameByOpenCodeId.get(row.agent_opencode_id) ?? null)
            : null,
        })),
      } satisfies OpenCodeThreadDetail;
    },

    async sendMessage(threadId, content, options) {
      const threadRow = await loadThreadRow(threadId);
      const agent = await loadAgent(threadRow.agent_id);
      if (!agent) {
        throw new AppError("not_found", `Agent introuvable pour la conversation ${threadId}.`);
      }
      const missionMetadata = {
        ...(options?.missionId ? { missionId: options.missionId } : {}),
        ...(options?.missionReference ? { missionReference: options.missionReference } : {}),
      };
      const messageResult = await db
        .from("opencode_messages")
        .insert({
          thread_id: threadId,
          role: "user",
          content,
          status: "queued",
          metadata: missionMetadata,
        })
        .select("*")
        .single();
      if (messageResult.error) throw new Error(messageResult.error.message);
      const messageRow = messageResult.data as MessageRow;
      const now = nowIso();
      const threadResult = await db
        .from("opencode_threads")
        .update({ last_message_at: now, updated_at: now })
        .eq("id", threadId)
        .select("*")
        .single();
      if (threadResult.error) throw new Error(threadResult.error.message);
      const commandResult = await db.from("opencode_commands").insert({
        kind: "prompt",
        payload: {
          threadId,
          agentOpenCodeId: agent.opencode_id,
          agentDisplayName: agent.display_name,
          userMessageId: messageRow.id,
          text: content,
          sessionId: threadRow.opencode_session_id,
          title: threadRow.title,
          ...missionMetadata,
        },
      });
      if (commandResult.error) throw new Error(commandResult.error.message);
      return {
        thread: toThread(threadResult.data as ThreadRow, agent),
        message: toMessage(messageRow),
      };
    },

    async interruptThread(threadId) {
      const threadRow = await loadThreadRow(threadId);
      if (!threadRow.opencode_session_id) return;
      const result = await db.from("opencode_commands").insert({
        kind: "interrupt",
        payload: {
          threadId,
          sessionId: threadRow.opencode_session_id,
        },
      });
      if (result.error) throw new Error(result.error.message);
    },

    async listPermissions() {
      const rows = unwrap(
        await db
          .from("opencode_permission_requests")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(100),
      ) as PermissionRow[];
      const agents = await loadAgentsMap();
      const names = new Map(
        [...agents.values()].map((agent) => [agent.opencode_id, agent.display_name]),
      );
      const items = rows.map((row) => ({
        ...toPermission(row),
        agentDisplayName: row.agent_opencode_id ? (names.get(row.agent_opencode_id) ?? null) : null,
      }));
      return items.sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        return b.createdAt.localeCompare(a.createdAt);
      });
    },

    async decidePermission(permissionId, decision, message) {
      if (decision !== "once" && decision !== "reject") {
        throw new AppError("validation_error", "Décision de permission invalide.");
      }
      const row = unwrap(
        await db
          .from("opencode_permission_requests")
          .select("*")
          .eq("id", permissionId)
          .maybeSingle(),
      ) as PermissionRow | null;
      if (!row) {
        throw new AppError("not_found", `Demande de permission introuvable : ${permissionId}.`);
      }
      if (row.status !== "pending") {
        throw new AppError("conflict", "Cette demande de permission a déjà été traitée.");
      }
      const updated = await db
        .from("opencode_permission_requests")
        .update({
          status: decision === "once" ? "approved" : "rejected",
          decision_message: message?.trim() ? message.trim() : null,
          decided_at: nowIso(),
        })
        .eq("id", permissionId)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updated.error) throw new Error(updated.error.message);
      if (!updated.data) {
        throw new AppError("conflict", "Cette demande de permission a déjà été traitée.");
      }
      const command = await db.from("opencode_commands").insert({
        kind: "permission_reply",
        payload: {
          permissionId: row.id,
          requestId: row.request_id,
          sessionId: row.session_id,
          threadId: row.thread_id,
          decision,
          message: message?.trim() ? message.trim() : null,
          agentOpenCodeId: row.agent_opencode_id,
        },
      });
      if (command.error) throw new Error(command.error.message);
    },

    async listRequests() {
      const requestsResult = (await db
        .from("team_requests")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(200)) as unknown as { data: unknown; error: { message: string } | null };
      if (requestsResult.error) throw new Error(requestsResult.error.message);
      const requestRows = (requestsResult.data ?? []) as RequestRow[];
      const decisionsResult = (await db
        .from("team_decisions")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500)) as unknown as { data: unknown; error: { message: string } | null };
      if (decisionsResult.error) throw new Error(decisionsResult.error.message);
      const decisionRows = (decisionsResult.data ?? []) as DecisionRow[];
      const latestByRequest = new Map<string, DecisionRow>();
      for (const decision of decisionRows) {
        if (!latestByRequest.has(decision.request_id)) {
          latestByRequest.set(decision.request_id, decision);
        }
      }
      const items = requestRows.map((row): TeamRequest => ({
        id: row.id,
        title: row.title,
        description: row.description,
        category: row.category,
        priority: row.priority,
        status: row.status,
        sourceFile: row.source_file,
        metadata: row.metadata ?? {},
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        latestDecision: latestByRequest.has(row.id)
          ? toDecision(latestByRequest.get(row.id)!)
          : null,
      }));
      return items.sort((a, b) => {
        if (a.status === "pending" && b.status !== "pending") return -1;
        if (a.status !== "pending" && b.status === "pending") return 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    },

    async decideRequest(requestId, decision, comment, decidedBy) {
      if (decision !== "approved" && decision !== "refused") {
        throw new AppError("validation_error", "Décision invalide.");
      }
      const row = unwrap(
        await db.from("team_requests").select("*").eq("id", requestId).maybeSingle(),
      ) as RequestRow | null;
      if (!row) {
        throw new AppError("not_found", `Demande de validation introuvable : ${requestId}.`);
      }
      if (row.status !== "pending") {
        throw new AppError("conflict", "Une décision a déjà été enregistrée pour cette demande.");
      }
      const decidedAt = nowIso();
      const cleanComment = comment?.trim() ? comment.trim() : null;
      const fileName = `${decidedAt.slice(0, 10)}-decision-fondateur-${slugify(requestId)}.md`;
      const decisionResult = await db
        .from("team_decisions")
        .insert({
          request_id: requestId,
          decision,
          comment: cleanComment,
          file_name: fileName,
          decided_by: decidedBy ?? null,
          status: "queued",
        })
        .select("*")
        .single();
      if (decisionResult.error) throw new Error(decisionResult.error.message);
      const decisionRow = decisionResult.data as DecisionRow;
      const updatedRequest = await db
        .from("team_requests")
        .update({ status: decision, updated_at: decidedAt })
        .eq("id", requestId)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updatedRequest.error) throw new Error(updatedRequest.error.message);
      if (!updatedRequest.data) {
        // La demande vient d'être tranchée par une autre requête : on retire la décision en double.
        await db.from("team_decisions").delete().eq("id", decisionRow.id);
        throw new AppError("conflict", "Une décision a déjà été enregistrée pour cette demande.");
      }
      const content = decisionMarkdown({
        request: { ...row, status: decision },
        decision,
        comment: cleanComment,
        decidedAt,
      });
      const command = await db.from("opencode_commands").insert({
        kind: "decision_write",
        payload: {
          decisionId: decisionRow.id,
          requestId,
          fileName,
          content,
        },
      });
      if (command.error) throw new Error(command.error.message);
      return { decisionId: decisionRow.id };
    },

    async watchdogStalledMissions() {
      return flagStalledMissions(db);
    },

    async enqueueSync() {
      const result = await db.from("opencode_commands").insert({ kind: "sync", payload: {} });
      if (result.error) throw new Error(result.error.message);
    },

    async createConnector(name) {
      const token = `prl_${randomBytes(24).toString("hex")}`;
      const tokenHash = hashConnectorToken(token);
      const existing = unwrap(
        await db.from("opencode_connectors").select("id, name").eq("name", name).maybeSingle(),
      ) as { id: string; name: string } | null;
      if (existing) {
        const updated = await db
          .from("opencode_connectors")
          .update({ token_hash: tokenHash })
          .eq("id", existing.id);
        if (updated.error) throw new Error(updated.error.message);
        return { id: existing.id, name: existing.name, token };
      }
      const inserted = await db
        .from("opencode_connectors")
        .insert({ name, token_hash: tokenHash })
        .select("id, name")
        .single();
      if (inserted.error) throw new Error(inserted.error.message);
      const row = inserted.data as { id: string; name: string };
      return { id: row.id, name: row.name, token };
    },

    // ------------------------------------------------------------------ Connecteur
    async authenticateConnector(token) {
      if (!token || token.length < 16) return null;
      const row = unwrap(
        await db
          .from("opencode_connectors")
          .select("id, name")
          .eq("token_hash", hashConnectorToken(token))
          .maybeSingle(),
      ) as { id: string; name: string } | null;
      return row ? { id: row.id, name: row.name } : null;
    },

    async heartbeat(connectorId, input) {
      const update: Record<string, unknown> = { last_seen_at: nowIso() };
      if (input.version) update.version = input.version;
      if (input.metadata !== undefined) update.metadata = input.metadata;
      const result = await db
        .from("opencode_connectors")
        .update(update)
        .eq("id", connectorId)
        .select("name")
        .single();
      if (result.error) throw new Error(result.error.message);
      return { name: (result.data as { name: string }).name };
    },

    async claimCommands(connectorId, limit = 3) {
      const result = (await db.rpc("opencode_claim_commands", {
        p_connector_id: connectorId,
        p_limit: limit,
      })) as { data: unknown; error: { message: string } | null };
      if (result.error) throw new Error(result.error.message);
      const rows = (result.data ?? []) as CommandRow[];
      return rows
        .map((row) => ({
          id: row.id,
          kind: row.kind,
          payload: row.payload ?? {},
          createdAt: row.created_at,
        }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    async completeCommand(connectorId, commandId, input) {
      const row = unwrap(
        await db
          .from("opencode_commands")
          .select("*")
          .eq("id", commandId)
          .eq("connector_id", connectorId)
          .maybeSingle(),
      ) as CommandRow | null;
      if (!row) {
        throw new AppError("not_found", `Commande introuvable : ${commandId}.`);
      }
      const completedAt = nowIso();
      const updated = await db
        .from("opencode_commands")
        .update({
          status: input.status,
          result: input.result ?? null,
          error: input.status === "error" ? (input.error ?? "Erreur du connecteur.") : null,
          completed_at: completedAt,
        })
        .eq("id", commandId)
        .eq("connector_id", connectorId);
      if (updated.error) throw new Error(updated.error.message);

      const payload = row.payload ?? {};
      const threadId = typeof payload.threadId === "string" ? payload.threadId : null;

      if (row.kind === "prompt" && threadId) {
        const sessionId =
          input.result && typeof input.result.sessionId === "string"
            ? input.result.sessionId
            : null;
        if (input.status === "done" && sessionId) {
          await db
            .from("opencode_threads")
            .update({ opencode_session_id: sessionId, updated_at: completedAt })
            .eq("id", threadId)
            .is("opencode_session_id", null);
        }
        const userMessageId =
          typeof payload.userMessageId === "string" ? payload.userMessageId : null;
        if (userMessageId) {
          if (input.status === "error") {
            await db
              .from("opencode_messages")
              .update({ status: "error", updated_at: completedAt })
              .eq("id", userMessageId)
              .eq("status", "queued");
          } else if (sessionId) {
            await db
              .from("opencode_messages")
              .update({ status: "sent", updated_at: completedAt })
              .eq("id", userMessageId)
              .eq("status", "queued");
          }
        }
      }

      if (row.kind === "decision_write") {
        const decisionId = typeof payload.decisionId === "string" ? payload.decisionId : null;
        if (decisionId) {
          if (input.status === "done") {
            const filePath =
              input.result && typeof input.result.filePath === "string"
                ? input.result.filePath
                : null;
            const result = await db
              .from("team_decisions")
              .update({
                status: "written",
                file_path: filePath,
                written_at: completedAt,
                error: null,
              })
              .eq("id", decisionId);
            if (result.error) throw new Error(result.error.message);
          } else {
            const result = await db
              .from("team_decisions")
              .update({ status: "error", error: input.error ?? "Écriture impossible." })
              .eq("id", decisionId);
            if (result.error) throw new Error(result.error.message);
          }
        }
      }
    },

    async syncAgents(input) {
      const rows = input.agents.map((agent, index) => ({
        opencode_id: agent.opencodeId,
        name: agent.name,
        display_name: agent.displayName,
        description: agent.description ?? null,
        role: agent.role,
        direction:
          agent.direction ??
          (agent.opencodeId.startsWith("direction/") ? agent.opencodeId.slice(10) : null),
        mode: agent.mode ?? null,
        model_provider: agent.modelProvider ?? null,
        model_name: agent.modelName ?? null,
        color: agent.color ?? null,
        sort_order: agent.sortOrder ?? index,
        is_primary: agent.isPrimary ?? agent.role === "dg",
        metadata: agent.metadata ?? {},
        synced_at: nowIso(),
      }));
      if (rows.length > 0) {
        const result = await db.from("opencode_agents").upsert(rows, { onConflict: "opencode_id" });
        if (result.error) throw new Error(result.error.message);
      }
      const snapshot = await db.from("opencode_snapshots").upsert(
        {
          kind: "workspace",
          payload: input.snapshot,
          synced_at: nowIso(),
        },
        { onConflict: "kind" },
      );
      if (snapshot.error) throw new Error(snapshot.error.message);
      return rows.length;
    },

    async syncRequests(requests) {
      if (requests.length === 0) return 0;
      const ids = requests.map((request) => request.id);
      const existingRows = unwrap(
        await db.from("team_requests").select("id, status").in("id", ids),
      ) as Array<{ id: string; status: string }>;
      const decided = new Set(
        existingRows.filter((row) => row.status !== "pending").map((row) => row.id),
      );
      const now = nowIso();
      const pendingRows = requests
        .filter((request) => !decided.has(request.id))
        .map((request) => ({
          id: request.id,
          title: request.title,
          description: request.description ?? null,
          category: request.category ?? null,
          priority: request.priority ?? null,
          status: "pending",
          source_file: request.sourceFile ?? null,
          metadata: request.metadata ?? {},
          updated_at: now,
        }));
      const decidedRows = requests
        .filter((request) => decided.has(request.id))
        .map((request) => ({
          id: request.id,
          title: request.title,
          description: request.description ?? null,
          category: request.category ?? null,
          priority: request.priority ?? null,
          source_file: request.sourceFile ?? null,
          metadata: request.metadata ?? {},
          updated_at: now,
        }));
      if (pendingRows.length > 0) {
        const result = await db.from("team_requests").upsert(pendingRows, { onConflict: "id" });
        if (result.error) throw new Error(result.error.message);
      }
      if (decidedRows.length > 0) {
        // Les demandes déjà tranchées gardent leur statut ; seul leur contenu source est rafraîchi.
        const result = await db.from("team_requests").upsert(decidedRows, { onConflict: "id" });
        if (result.error) throw new Error(result.error.message);
      }
      return requests.length;
    },

    async syncPermissions(permissions) {
      const now = nowIso();
      const incomingIds = permissions.map((permission) => permission.requestId);
      const existingRows =
        incomingIds.length > 0
          ? (unwrap(
              await db
                .from("opencode_permission_requests")
                .select("id, request_id, session_id, status")
                .in("request_id", incomingIds),
            ) as Array<{
              id: string;
              request_id: string;
              session_id: string;
              status: PermissionRow["status"];
            }>)
          : [];
      const existingByRequest = new Map(existingRows.map((row) => [row.request_id, row]));

      // Conversations liées aux sessions concernées (pour rattacher la permission à l'agent).
      const sessionIds = [...new Set(permissions.map((permission) => permission.sessionId))];
      const threads =
        sessionIds.length > 0
          ? (unwrap(
              await db
                .from("opencode_threads")
                .select("id, opencode_session_id, agent_id")
                .in("opencode_session_id", sessionIds),
            ) as Array<{ id: string; opencode_session_id: string; agent_id: string }>)
          : [];
      const threadBySession = new Map(threads.map((row) => [row.opencode_session_id, row]));
      const agents = await loadAgentsMap();

      for (const permission of permissions) {
        const existing = existingByRequest.get(permission.requestId);
        if (existing && existing.status !== "pending") {
          // Déjà tranchée par le fondateur : ne pas réécrire la décision.
          continue;
        }
        const thread = threadBySession.get(permission.sessionId);
        const agentOpenCodeId =
          permission.agentOpencodeId ??
          (thread ? (agents.get(thread.agent_id)?.opencode_id ?? null) : null);
        const fields = {
          session_id: permission.sessionId,
          thread_id: thread?.id ?? null,
          agent_opencode_id: agentOpenCodeId,
          action: permission.action,
          resources: permission.resources,
          message: permission.message ?? null,
          metadata: permission.metadata ?? {},
          updated_at: now,
        };
        if (existing) {
          const result = await db
            .from("opencode_permission_requests")
            .update(fields)
            .eq("id", existing.id);
          if (result.error) throw new Error(result.error.message);
        } else {
          const result = await db.from("opencode_permission_requests").insert({
            ...fields,
            request_id: permission.requestId,
            status: "pending",
            created_at: now,
          });
          if (result.error) throw new Error(result.error.message);
        }
      }

      // Toute demande encore en attente côté API mais disparue côté OpenCode est expirée.
      const pendingRows = unwrap(
        await db
          .from("opencode_permission_requests")
          .select("id, request_id")
          .eq("status", "pending"),
      ) as Array<{ id: string; request_id: string }>;
      const incoming = new Set(incomingIds);
      const staleIds = pendingRows
        .filter((row) => !incoming.has(row.request_id))
        .map((row) => row.id);
      if (staleIds.length > 0) {
        const result = await db
          .from("opencode_permission_requests")
          .update({
            status: "expired",
            updated_at: now,
          })
          .in("id", staleIds);
        if (result.error) throw new Error(result.error.message);
      }
      return permissions.length;
    },

    async syncMessages(input) {
      const thread = await loadThreadRow(input.threadId);
      const now = nowIso();
      let touched = false;
      let sessionBound = false;

      const ids: string[] = [];
      for (const message of input.messages) {
        const incomingMetadata = message.metadata ?? {};
        let fields = {
          role: message.role,
          content: message.content,
          status: message.status,
          opencode_message_id: message.opencodeMessageId ?? null,
          metadata: incomingMetadata,
          updated_at: now,
        };
        if (message.status === "error" && !fields.content.trim()) {
          const error = incomingMetadata.error;
          const cause =
            error &&
            typeof error === "object" &&
            typeof (error as { message?: unknown }).message === "string"
              ? String((error as { message: string }).message).trim()
              : typeof incomingMetadata.connectorNotice === "string"
                ? incomingMetadata.connectorNotice.trim()
                : "";
          fields = {
            ...fields,
            content: cause || "Exécution interrompue : aucune sortie exploitable n'a été produite.",
          };
        }
        if (message.id) {
          const prior = unwrap(
            await db
              .from("opencode_messages")
              .select("metadata")
              .eq("id", message.id)
              .eq("thread_id", input.threadId)
              .maybeSingle(),
          ) as { metadata: Record<string, unknown> | null } | null;
          fields = { ...fields, metadata: { ...(prior?.metadata ?? {}), ...incomingMetadata } };
          const updated = await db
            .from("opencode_messages")
            .update(fields)
            .eq("id", message.id)
            .eq("thread_id", input.threadId)
            .select("id")
            .maybeSingle();
          if (updated.error) throw new Error(updated.error.message);
          if (updated.data) {
            ids.push((updated.data as { id: string }).id);
            touched = true;
            continue;
          }
        }
        if (message.opencodeMessageId) {
          const existing = unwrap(
            await db
              .from("opencode_messages")
              .select("id, content, status, metadata")
              .eq("thread_id", input.threadId)
              .eq("opencode_message_id", message.opencodeMessageId)
              .maybeSingle(),
          ) as {
            id: string;
            content: string;
            status: string;
            metadata: Record<string, unknown> | null;
          } | null;
          if (existing) {
            const merged = { ...(existing.metadata ?? {}), ...incomingMetadata };
            if (
              existing.content !== fields.content ||
              existing.status !== fields.status ||
              JSON.stringify(existing.metadata ?? {}) !== JSON.stringify(merged)
            ) {
              const updated = await db
                .from("opencode_messages")
                .update({ ...fields, metadata: merged })
                .eq("id", existing.id);
              if (updated.error) throw new Error(updated.error.message);
              touched = true;
            }
            ids.push(existing.id);
            continue;
          }
        }
        const inserted = await db
          .from("opencode_messages")
          .insert({ ...fields, thread_id: input.threadId })
          .select("id")
          .single();
        if (inserted.error) throw new Error(inserted.error.message);
        ids.push((inserted.data as { id: string }).id);
        touched = true;
      }

      // Réconciliation des messages laissés « streaming » ou « error » vides par une interruption
      // du connecteur : jamais d'attente indéfinie ni d'erreur muette dans l'historique.
      const cutoff = new Date(Date.now() - 120_000).toISOString();
      const staleRows = await db
        .from("opencode_messages")
        .select("id, status, content, metadata")
        .eq("thread_id", input.threadId)
        .in("status", ["streaming", "error"])
        .lt("updated_at", cutoff);
      if (staleRows.error) throw new Error(staleRows.error.message);
      for (const row of (staleRows.data ?? []) as Array<{
        id: string;
        status: string;
        content: string;
        metadata: Record<string, unknown> | null;
      }>) {
        if (row.status === "streaming" && !ids.includes(row.id)) {
          const detail =
            "Message laissé en cours par une interruption du connecteur : aucune réponse exploitable n'a été reçue.";
          const update = await db
            .from("opencode_messages")
            .update({
              status: "error",
              content: detail,
              metadata: {
                ...(row.metadata ?? {}),
                error: { type: "orphan_stream", message: detail },
                synthetic: true,
              },
              updated_at: now,
            })
            .eq("id", row.id);
          if (update.error) throw new Error(update.error.message);
          touched = true;
        } else if (row.status === "error" && !row.content.trim()) {
          const error = row.metadata?.error;
          const cause =
            error &&
            typeof error === "object" &&
            typeof (error as { message?: unknown }).message === "string"
              ? String((error as { message: string }).message).trim()
              : "";
          const update = await db
            .from("opencode_messages")
            .update({
              content:
                cause || "Exécution interrompue : aucune sortie exploitable n'a été produite.",
              updated_at: now,
            })
            .eq("id", row.id);
          if (update.error) throw new Error(update.error.message);
          touched = true;
        }
      }

      // Retour réel d'une mission dispatchée : livrable + transition légale ou blocage motivé.
      for (const message of input.messages) {
        const metadata = message.metadata ?? {};
        const missionId = typeof metadata.missionId === "string" ? metadata.missionId : null;
        if (
          missionId &&
          message.role === "assistant" &&
          (message.status === "done" || message.status === "error") &&
          message.content.trim().length > 0
        ) {
          await recordMissionExecutionResult(db, {
            missionId,
            opencodeMessageId: message.opencodeMessageId ?? null,
            status: message.status,
            content: message.content,
            metadata,
          });
        }
      }

      // On ne bouscule l'horodatage de la conversation que si un message a réellement changé.
      if (input.sessionId && thread.opencode_session_id !== input.sessionId) {
        sessionBound = true;
      }
      if (touched || sessionBound) {
        const threadUpdate: Record<string, unknown> = { updated_at: now };
        if (touched) threadUpdate.last_message_at = now;
        if (sessionBound && input.sessionId) {
          threadUpdate.opencode_session_id = input.sessionId;
        }
        const threadResult = await db
          .from("opencode_threads")
          .update(threadUpdate)
          .eq("id", input.threadId);
        if (threadResult.error) throw new Error(threadResult.error.message);
      }
      return ids;
    },

    async listBoundThreads() {
      const result = (await db
        .from("opencode_threads")
        .select("id, agent_id, opencode_session_id, last_message_at")
        .not("opencode_session_id", "is", null)) as unknown as {
        data: unknown;
        error: { message: string } | null;
      };
      if (result.error) throw new Error(result.error.message);
      const rows = (result.data ?? []) as Array<{
        id: string;
        agent_id: string;
        opencode_session_id: string;
        last_message_at: string | null;
      }>;
      if (rows.length === 0) return [];
      const agents = await loadAgentsMap();
      return rows
        .map((row) => {
          const agent = agents.get(row.agent_id);
          return agent
            ? {
                threadId: row.id,
                sessionId: row.opencode_session_id,
                agentOpenCodeId: agent.opencode_id,
                lastMessageAt: row.last_message_at,
              }
            : null;
        })
        .filter(
          (
            item,
          ): item is {
            threadId: string;
            sessionId: string;
            agentOpenCodeId: string;
            lastMessageAt: string | null;
          } => item !== null,
        );
    },
  };
}
