import {
  ACTIVITY_PREFIXES,
  slugifyAgentName,
  type ActivityPage,
  type ActivityType,
  type Agent,
  type AgentBehavior,
  type AgentConversation,
  type AgentCreate,
  type AgentMission,
  type AgentSummary,
  type AgentTool,
  type AgentToolGrant,
  type AgentUpdate,
  type AutonomyLevel,
  type Capability,
  type Department,
  type Objective,
  type ObjectiveCreate,
  type ObjectiveUpdate,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Database, Json } from "./database.types";
import { DatabaseError } from "./errors";
import { unwrap } from "./query";

export interface ActivityFilter {
  type?: ActivityType | undefined;
  outcome?: "success" | "failed" | "denied" | "pending_approval" | undefined;
  from?: string | undefined;
  to?: string | undefined;
  before?: number | undefined;
  limit: number;
}

type AgentRow = Database["public"]["Tables"]["agents"]["Row"] & {
  departments: { name: string } | null;
};

/**
 * Agents IA (directeurs et sous-agents), objectifs, outils autorisés et activité.
 * Tout passe par la RLS de la personne connectée (`agents.read` / `agents.manage`).
 */
export interface AgentStore {
  list(): Promise<AgentSummary[]>;
  get(id: string): Promise<Agent | null>;
  /** Crée l'agent avec ses objectifs et ses outils ; en cas d'échec, rien ne subsiste. */
  create(input: AgentCreate): Promise<Agent>;
  update(id: string, patch: AgentUpdate): Promise<Agent | null>;
  /** Vrai si l'agent existait. Seuls les brouillons et les agents retirés peuvent être supprimés. */
  remove(id: string): Promise<boolean>;

  listObjectives(agentId: string): Promise<Objective[]>;
  addObjective(agentId: string, input: ObjectiveCreate): Promise<Objective>;
  updateObjective(
    agentId: string,
    objectiveId: string,
    patch: ObjectiveUpdate,
  ): Promise<Objective | null>;
  removeObjective(agentId: string, objectiveId: string): Promise<boolean>;

  listTools(agentId: string): Promise<AgentTool[]>;
  grantTool(agentId: string, grant: AgentToolGrant): Promise<AgentTool>;
  /** Révoque (n'efface jamais). Vrai si une permission active a été révoquée. */
  revokeTool(agentId: string, permissionId: string): Promise<boolean>;

  listCapabilities(): Promise<Capability[]>;
  listDepartments(): Promise<Department[]>;

  listMissions(agentId: string): Promise<AgentMission[]>;
  listConversations(agentId: string): Promise<AgentConversation[]>;
  listActivity(agentId: string, query: ActivityFilter): Promise<ActivityPage>;
}

const AGENT_COLUMNS =
  "id, slug, kind, status, display_name, title, personality, system_instructions, responsibilities, department_id, supervisor_agent_id, model_provider, model_name, autonomy_level, behavior, max_delegation_depth, monthly_budget_usd, config_version, created_at, updated_at, departments(name)";

function required<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined)
    throw new DatabaseError({ message: "Ligne introuvable." });
  return value as NonNullable<T>;
}

const iso = (value: string): string => new Date(value).toISOString();
const level = (value: number): AutonomyLevel => (value === 1 || value === 3 ? value : 2);

function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    status: row.status,
    displayName: row.display_name,
    title: row.title,
    personality: row.personality,
    systemInstructions: row.system_instructions,
    responsibilities: row.responsibilities,
    departmentId: row.department_id,
    departmentName: row.departments?.name ?? null,
    supervisorAgentId: row.supervisor_agent_id,
    modelProvider: row.model_provider,
    modelName: row.model_name,
    autonomyLevel: level(row.autonomy_level),
    behavior: (row.behavior ?? {}) as AgentBehavior,
    maxDelegationDepth: row.max_delegation_depth,
    monthlyBudgetUsd: row.monthly_budget_usd,
    configVersion: row.config_version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

type ObjectiveRow = Database["public"]["Tables"]["objectives"]["Row"];
function toObjective(row: ObjectiveRow): Objective {
  return {
    id: row.id,
    agentId: row.agent_id ?? "",
    title: row.title,
    description: row.description,
    status: row.status,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    createdAt: iso(row.created_at),
  };
}

type CapabilityRow = Pick<
  Database["public"]["Tables"]["capabilities"]["Row"],
  "id" | "slug" | "name" | "category" | "description" | "default_authorization_level" | "is_enabled"
>;
function toCapability(row: CapabilityRow): Capability {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    defaultAuthorizationLevel: level(row.default_authorization_level),
    isEnabled: row.is_enabled,
  };
}

const CAPABILITY_COLUMNS =
  "id, slug, name, category, description, default_authorization_level, is_enabled";
const TOOL_COLUMNS = `id, agent_id, authorization_level, granted_at, expires_at, capabilities(${CAPABILITY_COLUMNS})`;
type ToolRow = {
  id: string;
  agent_id: string;
  authorization_level: number;
  granted_at: string;
  expires_at: string | null;
  capabilities: CapabilityRow | null;
};
function toTool(row: ToolRow): AgentTool {
  if (!row.capabilities) throw new DatabaseError({ message: "Capacité introuvable." });
  return {
    id: row.id,
    agentId: row.agent_id,
    capability: toCapability(row.capabilities),
    authorizationLevel: level(row.authorization_level),
    grantedAt: iso(row.granted_at),
    expiresAt: row.expires_at ? iso(row.expires_at) : null,
  };
}

export function createAgentStore(client: TypedSupabaseClient, userId: string): AgentStore {
  const fetchAgent = async (id: string): Promise<Agent | null> => {
    const row = unwrap(
      await client.from("agents").select(AGENT_COLUMNS).eq("id", id).maybeSingle(),
    ) as unknown as AgentRow | null;
    return row ? toAgent(row) : null;
  };

  const fetchTool = async (permissionId: string): Promise<AgentTool> => {
    const row = unwrap(
      await client
        .from("agent_permissions")
        .select(TOOL_COLUMNS)
        .eq("id", permissionId)
        .maybeSingle(),
    ) as unknown as ToolRow | null;
    if (!row) throw new DatabaseError({ message: "Permission introuvable après création." });
    return toTool(row);
  };

  const uniqueSlug = async (base: string): Promise<string> => {
    const taken = new Set(
      (unwrap(await client.from("agents").select("slug").like("slug", `${base}%`)) ?? []).map(
        (row) => row.slug,
      ),
    );
    if (!taken.has(base)) return base;
    for (let n = 2; n < 1000; n += 1) {
      if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
    }
    return `${base}-${Date.now()}`;
  };

  const store: AgentStore = {
    async list() {
      const rows = (unwrap(
        await client.from("agents").select(AGENT_COLUMNS).order("display_name"),
      ) ?? []) as unknown as AgentRow[];
      const indicators = new Map(
        (unwrap(await client.rpc("agents_overview")) ?? []).map((row) => [row.agent_id, row]),
      );
      return rows.map((row) => {
        const { systemInstructions: _omitted, ...agent } = toAgent(row);
        void _omitted;
        const kpi = indicators.get(row.id);
        return {
          ...agent,
          indicators: {
            activeMissions: kpi?.active_missions ?? 0,
            completed30d: kpi?.completed_30d ?? 0,
            failed30d: kpi?.failed_30d ?? 0,
            costMonthUsd: Number(kpi?.cost_month_usd ?? 0),
            memoryEntries: kpi?.memory_entries ?? 0,
            objectivesActive: kpi?.objectives_active ?? 0,
            lastActivityAt: kpi?.last_activity_at ? iso(kpi.last_activity_at) : null,
          },
        };
      });
    },

    get: fetchAgent,

    async create(input) {
      const slug = await uniqueSlug(slugifyAgentName(input.displayName));
      // Toujours en brouillon d'abord : un brouillon est supprimable, donc réversible si une étape échoue.
      const inserted = required(
        unwrap(
          await client
            .from("agents")
            .insert({
              slug,
              kind: input.kind,
              status: "draft",
              department_id: input.departmentId,
              supervisor_agent_id: input.supervisorAgentId ?? null,
              display_name: input.displayName,
              title: input.title,
              personality: input.personality || null,
              system_instructions: input.systemInstructions,
              responsibilities: input.responsibilities,
              model_provider: input.modelProvider,
              model_name: input.modelName,
              autonomy_level: input.autonomyLevel,
              behavior: (input.behavior ?? {}) as NonNullable<Json>,
              max_delegation_depth: input.maxDelegationDepth,
              monthly_budget_usd: input.monthlyBudgetUsd ?? null,
            })
            .select("id")
            .single(),
        ),
      );
      const id = inserted.id;
      try {
        if (input.objectives.length > 0) {
          unwrap(
            await client.from("objectives").insert(
              input.objectives.map((objective) => ({
                agent_id: id,
                title: objective.title,
                description: objective.description ?? null,
                status: "active" as const,
                period_start: objective.periodStart,
                period_end: objective.periodEnd,
              })),
            ),
          );
        }
        if (input.tools.length > 0) {
          const capabilities = unwrap(
            await client
              .from("capabilities")
              .select("id, default_authorization_level")
              .in(
                "id",
                input.tools.map((tool) => tool.capabilityId),
              ),
          );
          const defaults = new Map(
            (capabilities ?? []).map((row) => [row.id, row.default_authorization_level]),
          );
          unwrap(
            await client.from("agent_permissions").insert(
              input.tools.map((tool) => ({
                agent_id: id,
                capability_id: tool.capabilityId,
                authorization_level:
                  tool.authorizationLevel ?? defaults.get(tool.capabilityId) ?? 2,
                granted_by_user_id: userId,
              })),
            ),
          );
        }
        if (input.status !== "draft") {
          unwrap(await client.from("agents").update({ status: input.status }).eq("id", id));
        }
      } catch (error) {
        await client.from("agents").delete().eq("id", id);
        throw error;
      }
      const created = await fetchAgent(id);
      if (!created) throw new DatabaseError({ message: "Agent introuvable après création." });
      return created;
    },

    async update(id, patch) {
      const changes: Database["public"]["Tables"]["agents"]["Update"] = {};
      if (patch.displayName !== undefined) changes.display_name = patch.displayName;
      if (patch.title !== undefined) changes.title = patch.title;
      if (patch.personality !== undefined) changes.personality = patch.personality || null;
      if (patch.systemInstructions !== undefined)
        changes.system_instructions = patch.systemInstructions;
      if (patch.responsibilities !== undefined) changes.responsibilities = patch.responsibilities;
      if (patch.modelProvider !== undefined) changes.model_provider = patch.modelProvider;
      if (patch.modelName !== undefined) changes.model_name = patch.modelName;
      if (patch.autonomyLevel !== undefined) changes.autonomy_level = patch.autonomyLevel;
      if (patch.behavior !== undefined) changes.behavior = patch.behavior as NonNullable<Json>;
      if (patch.maxDelegationDepth !== undefined)
        changes.max_delegation_depth = patch.maxDelegationDepth;
      if (patch.monthlyBudgetUsd !== undefined) changes.monthly_budget_usd = patch.monthlyBudgetUsd;
      if (patch.status !== undefined) changes.status = patch.status;
      const rows = unwrap(await client.from("agents").update(changes).eq("id", id).select("id"));
      if (!rows || rows.length === 0) return null;
      return fetchAgent(id);
    },

    async remove(id) {
      const rows = unwrap(await client.from("agents").delete().eq("id", id).select("id"));
      return (rows ?? []).length > 0;
    },

    async listObjectives(agentId) {
      const rows = unwrap(
        await client
          .from("objectives")
          .select("*")
          .eq("agent_id", agentId)
          .order("period_end", { ascending: false }),
      );
      return (rows ?? []).map(toObjective);
    },

    async addObjective(agentId, input) {
      const row = required(
        unwrap(
          await client
            .from("objectives")
            .insert({
              agent_id: agentId,
              title: input.title,
              description: input.description ?? null,
              status: input.status,
              period_start: input.periodStart,
              period_end: input.periodEnd,
            })
            .select("*")
            .single(),
        ),
      );
      return toObjective(row);
    },

    async updateObjective(agentId, objectiveId, patch) {
      const changes: Database["public"]["Tables"]["objectives"]["Update"] = {};
      if (patch.title !== undefined) changes.title = patch.title;
      if (patch.description !== undefined) changes.description = patch.description;
      if (patch.status !== undefined) changes.status = patch.status;
      if (patch.periodStart !== undefined) changes.period_start = patch.periodStart;
      if (patch.periodEnd !== undefined) changes.period_end = patch.periodEnd;
      const rows = unwrap(
        await client
          .from("objectives")
          .update(changes)
          .eq("id", objectiveId)
          .eq("agent_id", agentId)
          .select("*"),
      );
      const row = rows?.[0];
      return row ? toObjective(row) : null;
    },

    async removeObjective(agentId, objectiveId) {
      const rows = unwrap(
        await client
          .from("objectives")
          .delete()
          .eq("id", objectiveId)
          .eq("agent_id", agentId)
          .select("id"),
      );
      return (rows ?? []).length > 0;
    },

    async listTools(agentId) {
      const rows = unwrap(
        await client
          .from("agent_permissions")
          .select(TOOL_COLUMNS)
          .eq("agent_id", agentId)
          .is("revoked_at", null)
          .order("granted_at", { ascending: false }),
      ) as unknown as ToolRow[] | null;
      return (rows ?? []).map(toTool);
    },

    async grantTool(agentId, grant) {
      let authorizationLevel = grant.authorizationLevel;
      if (authorizationLevel === undefined) {
        const capability = unwrap(
          await client
            .from("capabilities")
            .select("default_authorization_level")
            .eq("id", grant.capabilityId)
            .maybeSingle(),
        );
        authorizationLevel = capability ? level(capability.default_authorization_level) : 2;
      }
      const inserted = required(
        unwrap(
          await client
            .from("agent_permissions")
            .insert({
              agent_id: agentId,
              capability_id: grant.capabilityId,
              authorization_level: authorizationLevel,
              granted_by_user_id: userId,
              expires_at: grant.expiresAt ?? null,
            })
            .select("id")
            .single(),
        ),
      );
      return fetchTool(inserted.id);
    },

    async revokeTool(agentId, permissionId) {
      const rows = unwrap(
        await client
          .from("agent_permissions")
          .update({ revoked_at: new Date().toISOString(), revoked_by_user_id: userId })
          .eq("id", permissionId)
          .eq("agent_id", agentId)
          .is("revoked_at", null)
          .select("id"),
      );
      return (rows ?? []).length > 0;
    },

    async listCapabilities() {
      const rows = unwrap(
        await client
          .from("capabilities")
          .select(CAPABILITY_COLUMNS)
          .order("category")
          .order("name"),
      );
      return (rows ?? []).map(toCapability);
    },

    async listDepartments() {
      const rows = unwrap(
        await client
          .from("departments")
          .select("id, slug, name, description")
          .eq("is_active", true)
          .order("display_order"),
      );
      return rows ?? [];
    },

    async listMissions(agentId) {
      const rows = unwrap(
        await client
          .from("mission_assignments")
          .select(
            "role, missions!inner(id, reference, title, status, priority, progress, due_at, updated_at)",
          )
          .eq("agent_id", agentId)
          .limit(100),
      ) as unknown as
        | {
            role: string;
            missions: {
              id: string;
              reference: string;
              title: string;
              status: string;
              priority: string;
              progress: number;
              due_at: string | null;
              updated_at: string;
            };
          }[]
        | null;
      return (rows ?? [])
        .map((row) => ({
          id: row.missions.id,
          reference: row.missions.reference,
          title: row.missions.title,
          status: row.missions.status,
          priority: row.missions.priority,
          progress: row.missions.progress,
          role: row.role,
          dueAt: row.missions.due_at ? iso(row.missions.due_at) : null,
          updatedAt: iso(row.missions.updated_at),
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    async listConversations(agentId) {
      const links = unwrap(
        await client
          .from("conversation_participants")
          .select("conversation_id")
          .eq("agent_id", agentId),
      );
      const ids = [...new Set((links ?? []).map((link) => link.conversation_id))];
      if (ids.length === 0) return [];
      const conversations = unwrap(
        await client
          .from("conversations")
          .select("id, title, kind, status, last_message_at")
          .in("id", ids)
          .order("last_message_at", { ascending: false, nullsFirst: false })
          .limit(20),
      );
      const list = conversations ?? [];
      const messages = unwrap(
        await client
          .from("messages")
          .select("conversation_id, content, created_at")
          .is("superseded_at", null)
          .in(
            "conversation_id",
            list.map((conversation) => conversation.id),
          )
          .order("created_at", { ascending: false })
          .limit(200),
      );
      const preview = new Map<string, string>();
      for (const message of messages ?? []) {
        if (!preview.has(message.conversation_id))
          preview.set(message.conversation_id, message.content);
      }
      return list.map((conversation) => ({
        id: conversation.id,
        title: conversation.title,
        kind: conversation.kind,
        status: conversation.status,
        lastMessageAt: conversation.last_message_at ? iso(conversation.last_message_at) : null,
        lastMessagePreview: (preview.get(conversation.id) ?? "").slice(0, 200) || null,
      }));
    },

    async listActivity(agentId, query) {
      let request = client
        .from("activity_logs")
        .select("id, occurred_at, action, outcome, entity_type, entity_id")
        .eq("actor_agent_id", agentId);
      if (query.type === "other") {
        for (const prefix of Object.values(ACTIVITY_PREFIXES)) {
          request = request.not("action", "like", `${prefix}%`);
        }
      } else if (query.type) {
        request = request.like("action", `${ACTIVITY_PREFIXES[query.type]}%`);
      }
      if (query.outcome) request = request.eq("outcome", query.outcome);
      if (query.from) request = request.gte("occurred_at", query.from);
      if (query.to) request = request.lte("occurred_at", query.to);
      if (query.before) request = request.lt("id", query.before);
      // Une ligne de plus que demandé : sa présence indique qu'il reste des pages.
      const rows =
        unwrap(await request.order("id", { ascending: false }).limit(query.limit + 1)) ?? [];
      const page = rows.slice(0, query.limit);
      return {
        items: page.map((row) => ({
          id: row.id,
          occurredAt: iso(row.occurred_at),
          action: row.action,
          outcome: row.outcome,
          entityType: row.entity_type,
          entityId: row.entity_id,
        })),
        nextBefore: rows.length > query.limit ? (page[page.length - 1]?.id ?? null) : null,
      };
    },
  };
  return store;
}
