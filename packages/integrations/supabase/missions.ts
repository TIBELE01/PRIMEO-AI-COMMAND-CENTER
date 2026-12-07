import {
  allowedMissionTransitions,
  OPEN_MISSION_STATUSES,
  TERMINAL_MISSION_STATUSES,
  type Mission,
  type MissionAssignmentInput,
  type MissionAssignee,
  type MissionConversationRef,
  type MissionCounts,
  type MissionCreate,
  type MissionDeliverable,
  type MissionEvent,
  type MissionFileRef,
  type MissionList,
  type MissionListQuery,
  type MissionReportRef,
  type MissionStatus,
  type MissionStatusChange,
  type MissionThreadComment,
  type MissionSummary,
  type MissionUpdate,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Database, Json } from "./database.types";
import { unwrap } from "./query";

/**
 * Missions du PDG : lecture sous RLS (`missions.read`), écriture par les fonctions SQL
 * `mission_*` (`missions.manage`) qui appliquent le cycle de vie et journalisent chaque changement.
 */
export interface MissionStore {
  list(query: MissionListQuery): Promise<MissionList>;
  counts(): Promise<MissionCounts>;
  get(id: string): Promise<Mission | null>;
  create(input: MissionCreate): Promise<string>;
  update(id: string, patch: MissionUpdate): Promise<void>;
  setAssignments(id: string, assignments: MissionAssignmentInput[]): Promise<void>;
  changeStatus(id: string, change: MissionStatusChange): Promise<void>;
  comment(id: string, note: string): Promise<void>;
  remove(id: string): Promise<void>;
}

type MissionRow = Database["public"]["Tables"]["missions"]["Row"];
type AssignmentRow = {
  mission_id: string;
  role: MissionAssignee["role"];
  agent_id: string;
  agents: { display_name: string; title: string } | null;
};

const iso = (value: string): string => new Date(value).toISOString();
const isoOrNull = (value: string | null): string | null => (value ? iso(value) : null);
const ASSIGNMENT_COLUMNS = "mission_id, role, agent_id, agents(display_name, title)";
const SUMMARY_COLUMNS =
  "id, reference, title, status, priority, progress, level, parent_mission_id, due_at, created_at, updated_at";
const DAY_MS = 86_400_000;

const ROLE_ORDER: Record<string, number> = { lead: 0, contributor: 1, reviewer: 2 };

function toAssignees(rows: AssignmentRow[]): MissionAssignee[] {
  return rows
    .map((row) => ({
      agentId: row.agent_id,
      displayName: row.agents?.display_name ?? "Agent",
      title: row.agents?.title ?? "",
      role: row.role,
    }))
    .sort(
      (a, b) =>
        (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) ||
        a.displayName.localeCompare(b.displayName, "fr"),
    );
}

function toSummary(
  row: Pick<
    MissionRow,
    | "id"
    | "reference"
    | "title"
    | "status"
    | "priority"
    | "progress"
    | "level"
    | "parent_mission_id"
    | "due_at"
    | "created_at"
    | "updated_at"
  >,
  assignments: AssignmentRow[],
): MissionSummary {
  return {
    id: row.id,
    reference: row.reference,
    title: row.title,
    status: row.status,
    priority: row.priority,
    progress: row.progress,
    level: row.level,
    parentMissionId: row.parent_mission_id,
    dueAt: isoOrNull(row.due_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    assignees: toAssignees(assignments),
  };
}

/** Échappe les caractères spéciaux d'un motif `ilike` / d'une liste PostgREST. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_,()]/g, " ").trim()}%`;
}

export function createMissionStore(client: TypedSupabaseClient): MissionStore {
  async function assignmentsOf(ids: string[]): Promise<Map<string, AssignmentRow[]>> {
    const map = new Map<string, AssignmentRow[]>();
    if (ids.length === 0) return map;
    const rows = unwrap(
      await client.from("mission_assignments").select(ASSIGNMENT_COLUMNS).in("mission_id", ids),
    ) as unknown as AssignmentRow[] | null;
    for (const row of rows ?? []) {
      const list = map.get(row.mission_id) ?? [];
      list.push(row);
      map.set(row.mission_id, list);
    }
    return map;
  }

  async function counts(): Promise<MissionCounts> {
    const rows = unwrap(await client.from("missions").select("status, due_at").limit(10_000)) ?? [];
    const byStatus: Record<string, number> = {};
    const now = Date.now();
    let overdue = 0;
    for (const row of rows) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
      if (
        row.due_at &&
        new Date(row.due_at).getTime() < now &&
        !(TERMINAL_MISSION_STATUSES as readonly string[]).includes(row.status)
      )
        overdue += 1;
    }
    return { total: rows.length, byStatus, overdue };
  }

  async function names(table: "users" | "agents", ids: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const unique = [...new Set(ids)];
    if (unique.length === 0) return map;
    if (table === "users") {
      const rows =
        unwrap(await client.from("users").select("id, full_name").in("id", unique)) ?? [];
      for (const row of rows) map.set(row.id, row.full_name);
    } else {
      const rows =
        unwrap(await client.from("agents").select("id, display_name").in("id", unique)) ?? [];
      for (const row of rows) map.set(row.id, row.display_name);
    }
    return map;
  }

  return {
    async list(query) {
      let restrictTo: string[] | null = null;
      if (query.agentId) {
        const rows =
          unwrap(
            await client
              .from("mission_assignments")
              .select("mission_id")
              .eq("agent_id", query.agentId)
              .limit(5000),
          ) ?? [];
        restrictTo = rows.map((row) => row.mission_id);
        if (restrictTo.length === 0) return { items: [], total: 0, counts: await counts() };
      }

      let request = client.from("missions").select(SUMMARY_COLUMNS, { count: "exact" });
      if (restrictTo) request = request.in("id", restrictTo);
      if (query.status) request = request.eq("status", query.status);
      if (query.scope === "open") request = request.in("status", [...OPEN_MISSION_STATUSES]);
      if (query.scope === "closed") request = request.in("status", [...TERMINAL_MISSION_STATUSES]);
      if (query.priority) request = request.eq("priority", query.priority);
      if (query.q) {
        const pattern = likePattern(query.q);
        request = request.or(`title.ilike.${pattern},reference.ilike.${pattern}`);
      }
      const now = new Date();
      switch (query.due) {
        case "overdue":
          request = request
            .lt("due_at", now.toISOString())
            .in("status", [...OPEN_MISSION_STATUSES]);
          break;
        case "week":
          request = request
            .gte("due_at", now.toISOString())
            .lte("due_at", new Date(now.getTime() + 7 * DAY_MS).toISOString());
          break;
        case "later":
          request = request.gt("due_at", new Date(now.getTime() + 7 * DAY_MS).toISOString());
          break;
        case "none":
          request = request.is("due_at", null);
          break;
        default:
          break;
      }
      switch (query.sort) {
        case "due":
          request = request.order("due_at", { ascending: true, nullsFirst: false });
          break;
        case "priority":
          request = request
            .order("priority", { ascending: false })
            .order("updated_at", { ascending: false });
          break;
        case "created":
          request = request.order("created_at", { ascending: false });
          break;
        default:
          request = request.order("updated_at", { ascending: false });
      }
      request = request.order("id").range(query.offset, query.offset + query.limit - 1);

      const result = await request;
      const rows = unwrap(result) ?? [];
      const assignments = await assignmentsOf(rows.map((row) => row.id));
      return {
        items: rows.map((row) => toSummary(row, assignments.get(row.id) ?? [])),
        total: result.count ?? rows.length,
        counts: await counts(),
      };
    },

    counts,

    async get(id) {
      const row = unwrap(await client.from("missions").select("*").eq("id", id).maybeSingle());
      if (!row) return null;

      const [
        assignments,
        eventRows,
        reportRows,
        linkRows,
        conversationRows,
        deliverableRows,
        commentRows,
      ] = await Promise.all([
        assignmentsOf([id]),
        client
          .from("mission_events")
          .select("*")
          .eq("mission_id", id)
          .order("id", { ascending: false })
          .limit(500)
          .then(unwrap),
        client
          .from("reports")
          .select("id, title, summary, status, author_agent_id, created_at")
          .eq("mission_id", id)
          .order("created_at", { ascending: false })
          .limit(50)
          .then(unwrap),
        client
          .from("file_links")
          .select("file_id")
          .eq("entity_type", "mission")
          .eq("entity_id", id)
          .then(unwrap),
        client
          .from("conversations")
          .select("id, title, kind, last_message_at, created_at")
          .eq("mission_id", id)
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(20)
          .then(unwrap),
        client
          .from("mission_deliverables")
          .select("*")
          .eq("mission_id", id)
          .order("version", { ascending: false })
          .limit(50)
          .then(unwrap),
        client
          .from("mission_comments")
          .select("*")
          .eq("mission_id", id)
          .order("created_at", { ascending: true })
          .limit(500)
          .then(unwrap),
      ]);

      const fileIds = (linkRows ?? []).map((link) => link.file_id);
      const fileRows = fileIds.length
        ? unwrap(
            await client
              .from("files")
              .select("id, original_name, mime_type, size_bytes, created_at")
              .in("id", fileIds),
          )
        : [];

      const events = eventRows ?? [];
      const userNames = await names(
        "users",
        [
          row.created_by_user_id,
          row.validated_by_user_id,
          ...events.map((event) => event.actor_user_id),
          ...(deliverableRows ?? []).flatMap((d) => [
            d.submitted_by_user_id,
            d.reviewed_by_user_id,
          ]),
          ...(commentRows ?? []).map((c) => c.author_user_id),
        ].filter((value): value is string => Boolean(value)),
      );
      const agentNames = await names(
        "agents",
        [
          ...events.map((event) => event.actor_agent_id),
          ...(reportRows ?? []).map((report) => report.author_agent_id),
          ...(deliverableRows ?? []).map((d) => d.author_agent_id),
          ...(commentRows ?? []).map((c) => c.author_agent_id),
        ].filter((value): value is string => Boolean(value)),
      );

      const missionEvents: MissionEvent[] = events.map((event) => ({
        id: event.id,
        type: event.event_type,
        fromStatus: event.from_status,
        toStatus: event.to_status,
        progress: event.progress,
        note: event.note,
        actorType: event.actor_type,
        actorName:
          (event.actor_user_id ? userNames.get(event.actor_user_id) : undefined) ??
          (event.actor_agent_id ? agentNames.get(event.actor_agent_id) : undefined) ??
          null,
        createdAt: iso(event.created_at),
      }));
      const reports: MissionReportRef[] = (reportRows ?? []).map((report) => ({
        id: report.id,
        title: report.title,
        summary: report.summary,
        status: report.status,
        authorName: report.author_agent_id
          ? (agentNames.get(report.author_agent_id) ?? null)
          : null,
        createdAt: iso(report.created_at),
      }));
      const files: MissionFileRef[] = (fileRows ?? []).map((file) => ({
        id: file.id,
        name: file.original_name,
        mimeType: file.mime_type,
        sizeBytes: file.size_bytes,
        createdAt: iso(file.created_at),
      }));
      const conversations: MissionConversationRef[] = (conversationRows ?? []).map((c) => ({
        id: c.id,
        title: c.title,
        kind: c.kind,
        lastMessageAt: isoOrNull(c.last_message_at),
      }));

      const deliverables: MissionDeliverable[] = (deliverableRows ?? []).map((d) => ({
        id: d.id,
        missionId: d.mission_id,
        version: d.version,
        kind: d.kind as MissionDeliverable["kind"],
        title: d.title,
        content: d.content,
        status: d.status as MissionDeliverable["status"],
        authorName: d.author_agent_id ? (agentNames.get(d.author_agent_id) ?? null) : null,
        submittedByName: d.submitted_by_user_id
          ? (userNames.get(d.submitted_by_user_id) ?? null)
          : null,
        reviewNote: d.review_note,
        reviewedByName: d.reviewed_by_user_id
          ? (userNames.get(d.reviewed_by_user_id) ?? null)
          : null,
        reviewedAt: isoOrNull(d.reviewed_at),
        createdAt: iso(d.created_at),
      }));
      const comments: MissionThreadComment[] = (commentRows ?? []).map((c) => ({
        id: c.id,
        missionId: c.mission_id,
        parentId: c.parent_id,
        authorType: c.author_type as "user" | "agent",
        authorName:
          (c.author_agent_id ? agentNames.get(c.author_agent_id) : undefined) ??
          (c.author_user_id ? userNames.get(c.author_user_id) : undefined) ??
          "Inconnu",
        authorAgentId: c.author_agent_id,
        body: c.body,
        createdAt: iso(c.created_at),
      }));

      return {
        ...toSummary(row, assignments.get(id) ?? []),
        description: row.description,
        objective: row.objective,
        deliverable: row.deliverable,
        resultSummary: row.result_summary,
        metadata: (row.metadata ?? {}) as Record<string, unknown>,
        startedAt: isoOrNull(row.started_at),
        submittedAt: isoOrNull(row.submitted_at),
        validatedAt: isoOrNull(row.validated_at),
        validatedByName: row.validated_by_user_id
          ? (userNames.get(row.validated_by_user_id) ?? null)
          : null,
        completedAt: isoOrNull(row.completed_at),
        createdByName: row.created_by_user_id
          ? (userNames.get(row.created_by_user_id) ?? null)
          : null,
        allowedTransitions: allowedMissionTransitions(row.status),
        events: missionEvents,
        reports,
        files,
        conversations,
        deliverables,
        comments,
      };
    },

    async create(input) {
      const id = unwrap(
        await client.rpc("mission_create", {
          p_title: input.title,
          ...(input.description ? { p_description: input.description } : {}),
          ...(input.objective ? { p_objective: input.objective } : {}),
          p_priority: input.priority,
          ...(input.dueAt ? { p_due_at: input.dueAt } : {}),
          ...(input.deliverable ? { p_deliverable: input.deliverable } : {}),
          p_assignments: input.assignments as unknown as Json,
        }),
      );
      return id as string;
    },

    async update(id, patch) {
      const body: Record<string, Json> = {};
      if (patch.title !== undefined) body.title = patch.title;
      if (patch.description !== undefined) body.description = patch.description;
      if (patch.objective !== undefined) body.objective = patch.objective;
      if (patch.deliverable !== undefined) body.deliverable = patch.deliverable;
      if (patch.priority !== undefined) body.priority = patch.priority;
      if (patch.dueAt !== undefined) body.due_at = patch.dueAt;
      if (patch.progress !== undefined) body.progress = patch.progress;
      unwrap(await client.rpc("mission_update", { p_id: id, p_patch: body }));
    },

    async setAssignments(id, assignments) {
      unwrap(
        await client.rpc("mission_set_assignments", {
          p_id: id,
          p_assignments: assignments as unknown as Json,
        }),
      );
    },

    async changeStatus(id, change) {
      unwrap(
        await client.rpc("mission_transition", {
          p_id: id,
          p_to: change.to as MissionStatus,
          ...(change.note ? { p_note: change.note } : {}),
          ...(change.resultSummary ? { p_result_summary: change.resultSummary } : {}),
        }),
      );
    },

    async comment(id, note) {
      unwrap(await client.rpc("mission_comment", { p_id: id, p_note: note }));
    },

    async remove(id) {
      unwrap(await client.rpc("mission_delete", { p_id: id }));
    },
  };
}
