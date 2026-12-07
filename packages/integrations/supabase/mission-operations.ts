import {
  agentTaskListSchema,
  describeSchedule,
  missionAnalyticsSchema,
  missionTreeSchema,
  orgChartSchema,
  type AgentTaskList,
  type MissionTree,
  type OrgChart,
  type DeliveryItem,
  type DeliveryList,
  type DeliveryListQuery,
  type MissionAnalytics,
  type MissionAnalyticsQuery,
  type MissionDeliverable,
  type MissionDeliverableReview,
  type MissionDeliverableSubmit,
  type MissionSchedule,
  type MissionScheduleInput,
  type MissionTemplate,
  type MissionTemplateInput,
  type MissionThreadCommentCreate,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Json } from "./database.types";
import { callRpc } from "./agent-runtime";
import { unwrap } from "./query";

/**
 * Livraison des résultats, modèles, récurrence, fils de discussion et analytique des missions.
 * Lecture sous RLS (`missions.read`) ; écriture par les fonctions SQL gardées par `missions.manage`.
 */
export interface MissionOperationsStore {
  /** Hiérarchie : organigramme, tâches d'un agent, arbre d'une mission (PDG → DG → directeurs → sous-agents). */
  orgChart(): Promise<OrgChart>;
  agentTasks(agentId: string, limit: number): Promise<AgentTaskList>;
  missionTree(rootId: string): Promise<MissionTree>;

  listDeliveries(query: DeliveryListQuery): Promise<DeliveryList>;
  submitDeliverable(missionId: string, input: MissionDeliverableSubmit): Promise<string>;
  reviewDeliverable(id: string, review: MissionDeliverableReview): Promise<void>;

  listTemplates(): Promise<MissionTemplate[]>;
  getTemplate(id: string): Promise<MissionTemplate | null>;
  saveTemplate(id: string | null, input: MissionTemplateInput): Promise<string>;
  templateFromMission(
    missionId: string,
    name: string,
    departmentId?: string | null,
  ): Promise<string>;
  deleteTemplate(id: string): Promise<void>;
  launchTemplate(id: string, dueAt?: string | null): Promise<string>;

  listSchedules(): Promise<MissionSchedule[]>;
  saveSchedule(id: string | null, input: MissionScheduleInput): Promise<string>;
  setScheduleEnabled(id: string, enabled: boolean): Promise<void>;
  deleteSchedule(id: string): Promise<void>;
  runDueSchedules(): Promise<number>;

  addComment(missionId: string, input: MissionThreadCommentCreate): Promise<string>;
  deleteComment(id: string): Promise<void>;

  analytics(query: MissionAnalyticsQuery): Promise<MissionAnalytics>;
}

const iso = (value: string): string => new Date(value).toISOString();
const isoOrNull = (value: string | null): string | null => (value ? iso(value) : null);
const DAY_MS = 86_400_000;

export function createMissionOperationsStore(client: TypedSupabaseClient): MissionOperationsStore {
  async function names(table: "users" | "agents", ids: (string | null)[]) {
    const map = new Map<string, string>();
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return map;
    if (table === "users") {
      const rows = unwrap(await client.from("users").select("id, full_name").in("id", unique));
      for (const row of rows ?? []) map.set(row.id, row.full_name);
    } else {
      const rows = unwrap(await client.from("agents").select("id, display_name").in("id", unique));
      for (const row of rows ?? []) map.set(row.id, row.display_name);
    }
    return map;
  }

  async function templatesFor(ids: string[] | null): Promise<MissionTemplate[]> {
    let request = client
      .from("mission_templates")
      .select("*")
      .order("name", { ascending: true })
      .limit(500);
    if (ids) request = request.in("id", ids);
    const rows = unwrap(await request) ?? [];
    const departments = new Map<string, string>();
    const deptIds = [...new Set(rows.map((r) => r.department_id).filter(Boolean))] as string[];
    if (deptIds.length) {
      for (const d of unwrap(
        await client.from("departments").select("id, name").in("id", deptIds),
      ) ?? [])
        departments.set(d.id, d.name);
    }
    const agentIds = new Set<string>();
    for (const row of rows)
      for (const a of (row.assignments as { agentId?: string }[]) ?? [])
        if (a.agentId) agentIds.add(a.agentId);
    const agents = new Map<string, { displayName: string; title: string }>();
    if (agentIds.size) {
      const list =
        unwrap(
          await client
            .from("agents")
            .select("id, display_name, title")
            .in("id", [...agentIds]),
        ) ?? [];
      for (const a of list) agents.set(a.id, { displayName: a.display_name, title: a.title });
    }
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      departmentId: row.department_id,
      departmentName: row.department_id ? (departments.get(row.department_id) ?? null) : null,
      title: row.title,
      missionDescription: row.mission_description,
      objective: row.objective,
      deliverable: row.deliverable,
      priority: row.priority,
      dueOffsetDays: row.due_offset_days,
      assignments: ((row.assignments as { agentId: string; role?: string }[]) ?? []).map((a) => ({
        agentId: a.agentId,
        role: (a.role ?? "contributor") as "lead" | "contributor" | "reviewer",
        displayName: agents.get(a.agentId)?.displayName ?? null,
        title: agents.get(a.agentId)?.title ?? null,
      })),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    }));
  }

  const templatePayload = (input: MissionTemplateInput): Json => ({
    name: input.name,
    description: input.description ?? null,
    departmentId: input.departmentId ?? null,
    title: input.title,
    missionDescription: input.missionDescription ?? null,
    objective: input.objective ?? null,
    deliverable: input.deliverable ?? null,
    priority: input.priority,
    dueOffsetDays: input.dueOffsetDays ?? null,
    assignments: input.assignments.map((a) => ({ agentId: a.agentId, role: a.role })),
  });

  return {
    async listDeliveries(query) {
      let request = client
        .from("mission_deliverables")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(query.limit);
      if (query.filter === "pending") request = request.eq("status", "submitted");
      if (query.filter === "reviewed") request = request.neq("status", "submitted");
      const rows = unwrap(await request) ?? [];
      const pending =
        (
          await client
            .from("mission_deliverables")
            .select("id", { count: "exact", head: true })
            .eq("status", "submitted")
        ).count ?? 0;
      if (rows.length === 0) return { items: [], pendingCount: pending };

      const missionIds = [...new Set(rows.map((r) => r.mission_id))];
      const missions =
        unwrap(
          await client
            .from("missions")
            .select("id, reference, title, status, priority, due_at")
            .in("id", missionIds),
        ) ?? [];
      const leads =
        unwrap(
          await client
            .from("mission_assignments")
            .select("mission_id, agents(display_name)")
            .in("mission_id", missionIds)
            .eq("role", "lead"),
        ) ?? [];
      const leadByMission = new Map<string, string>();
      for (const l of leads as unknown as {
        mission_id: string;
        agents: { display_name: string } | null;
      }[])
        if (l.agents) leadByMission.set(l.mission_id, l.agents.display_name);
      const userNames = await names(
        "users",
        rows.flatMap((r) => [r.submitted_by_user_id, r.reviewed_by_user_id]),
      );
      const agentNames = await names(
        "agents",
        rows.map((r) => r.author_agent_id),
      );
      const missionById = new Map(missions.map((m) => [m.id, m]));

      const items: DeliveryItem[] = [];
      for (const r of rows) {
        const m = missionById.get(r.mission_id);
        if (!m) continue;
        const deliverable: MissionDeliverable = {
          id: r.id,
          missionId: r.mission_id,
          version: r.version,
          kind: r.kind as MissionDeliverable["kind"],
          title: r.title,
          content: r.content,
          status: r.status as MissionDeliverable["status"],
          authorName: r.author_agent_id ? (agentNames.get(r.author_agent_id) ?? null) : null,
          submittedByName: r.submitted_by_user_id
            ? (userNames.get(r.submitted_by_user_id) ?? null)
            : null,
          reviewNote: r.review_note,
          reviewedByName: r.reviewed_by_user_id
            ? (userNames.get(r.reviewed_by_user_id) ?? null)
            : null,
          reviewedAt: isoOrNull(r.reviewed_at),
          createdAt: iso(r.created_at),
        };
        items.push({
          deliverable,
          mission: {
            id: m.id,
            reference: m.reference,
            title: m.title,
            status: m.status,
            priority: m.priority,
            dueAt: isoOrNull(m.due_at),
            leadName: leadByMission.get(m.id) ?? null,
          },
        });
      }
      return { items, pendingCount: pending };
    },

    async submitDeliverable(missionId, input) {
      const id = unwrap(
        await client.rpc("mission_deliverable_submit", {
          p_mission: missionId,
          p_kind: input.kind,
          p_title: input.title,
          p_content: input.content,
          ...(input.summary ? { p_summary: input.summary } : {}),
          ...(input.agentId ? { p_agent_id: input.agentId } : {}),
        }),
      );
      return id as string;
    },

    async reviewDeliverable(id, review) {
      unwrap(
        await client.rpc("mission_deliverable_review", {
          p_id: id,
          p_decision: review.decision,
          ...(review.note ? { p_note: review.note } : {}),
        }),
      );
    },

    listTemplates: () => templatesFor(null),

    async getTemplate(id) {
      return (await templatesFor([id]))[0] ?? null;
    },

    async saveTemplate(id, input) {
      return unwrap(
        await client.rpc("mission_template_save", { p_id: id, p_data: templatePayload(input) }),
      ) as string;
    },

    async templateFromMission(missionId, name, departmentId) {
      return unwrap(
        await client.rpc("mission_template_from_mission", {
          p_mission: missionId,
          p_name: name,
          ...(departmentId ? { p_department_id: departmentId } : {}),
        }),
      ) as string;
    },

    async deleteTemplate(id) {
      unwrap(await client.rpc("mission_template_delete", { p_id: id }));
    },

    async launchTemplate(id, dueAt) {
      return unwrap(
        await client.rpc("mission_template_launch", {
          p_template: id,
          ...(dueAt ? { p_due_at: dueAt } : {}),
        }),
      ) as string;
    },

    async listSchedules() {
      const rows =
        unwrap(
          await client
            .from("mission_schedules")
            .select("*")
            .not("template_id", "is", null)
            .order("created_at", { ascending: false })
            .limit(200),
        ) ?? [];
      const templateIds = [...new Set(rows.map((r) => r.template_id).filter(Boolean))] as string[];
      const templates = new Map<string, string>();
      if (templateIds.length) {
        for (const t of unwrap(
          await client.from("mission_templates").select("id, name").in("id", templateIds),
        ) ?? [])
          templates.set(t.id, t.name);
      }
      return rows.map((r) => {
        const frequency = r.frequency as MissionSchedule["frequency"];
        return {
          id: r.id,
          name: r.name,
          templateId: r.template_id as string,
          templateName: templates.get(r.template_id as string) ?? "Modèle supprimé",
          frequency,
          weekday: r.weekday,
          monthDay: r.month_day,
          runTime: r.run_time.slice(0, 5),
          timezone: r.timezone,
          isEnabled: r.is_enabled,
          nextRunAt: isoOrNull(r.next_run_at),
          lastRunAt: isoOrNull(r.last_run_at),
          occurrences: r.occurrences,
          description: describeSchedule({
            frequency,
            weekday: r.weekday,
            monthDay: r.month_day,
            runTime: r.run_time,
          }),
          createdAt: iso(r.created_at),
        };
      });
    },

    async saveSchedule(id, input) {
      return unwrap(
        await client.rpc("mission_schedule_save", {
          p_id: id,
          p_data: {
            name: input.name,
            templateId: input.templateId,
            frequency: input.frequency,
            weekday: input.weekday ?? null,
            monthDay: input.monthDay ?? null,
            runTime: input.runTime,
            timezone: input.timezone,
          },
        }),
      ) as string;
    },

    async setScheduleEnabled(id, enabled) {
      unwrap(await client.rpc("mission_schedule_set_enabled", { p_id: id, p_enabled: enabled }));
    },

    async deleteSchedule(id) {
      unwrap(await client.rpc("mission_schedule_delete", { p_id: id }));
    },

    async runDueSchedules() {
      return unwrap(await client.rpc("mission_schedules_run_due")) as number;
    },

    async addComment(missionId, input) {
      return unwrap(
        await client.rpc("mission_comment_add", {
          p_mission: missionId,
          p_body: input.body,
          ...(input.parentId ? { p_parent: input.parentId } : {}),
          ...(input.agentId ? { p_agent_id: input.agentId } : {}),
        }),
      ) as string;
    },

    async deleteComment(id) {
      unwrap(await client.rpc("mission_comment_delete", { p_id: id }));
    },

    async orgChart() {
      return orgChartSchema.parse(await callRpc(client, "org_chart"));
    },

    async agentTasks(agentId, limit) {
      return agentTaskListSchema.parse(
        await callRpc(client, "agent_tasks", { p_agent_id: agentId, p_limit: limit }),
      );
    },

    async missionTree(rootId) {
      return missionTreeSchema.parse(await callRpc(client, "mission_tree", { p_root: rootId }));
    },

    async analytics(query) {
      const to = new Date();
      const from = new Date(to.getTime() - query.days * DAY_MS);
      const raw = unwrap(
        await client.rpc("mission_analytics", {
          p_from: from.toISOString(),
          p_to: to.toISOString(),
          p_bucket: query.bucket,
        }),
      );
      return missionAnalyticsSchema.parse(raw);
    },
  };
}
