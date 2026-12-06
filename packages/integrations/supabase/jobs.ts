import {
  agentRuntimeSchema,
  consistencyReportSchema,
  schedulerTickSchema,
  type AgentRuntime,
  type ConsistencyReport,
  type Job,
  type JobCounts,
  type JobDetail,
  type JobEnqueue,
  type JobList,
  type JobListQuery,
  type JobLog,
  type JobPolicy,
  type JobPolicyUpdate,
  type ScheduledTask,
  type ScheduledTaskInput,
  type ToolMatrix,
  type SchedulerTick,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Json, Tables } from "./database.types";
import { unwrap } from "./query";

/** Un moteur est « vivant » s'il a battu dans cette fenêtre (il bat toutes les ~15 s). */
export const ENGINE_ALIVE_SECONDS = 60;

type JobRow = Tables<"jobs">;

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** Ligne SQL (ou JSON renvoyé par `job_claim`) → traitement de l'API. */
export function toJob(row: JobRow, agentName: string | null = null): Job {
  return {
    id: row.id,
    kind: row.kind as Job["kind"],
    status: row.status as Job["status"],
    priority: row.priority,
    title: row.title,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    runAt: row.run_at,
    error: row.error,
    result: row.result === null ? null : asRecord(row.result),
    payload: asRecord(row.payload),
    lockedBy: row.locked_by,
    heartbeatAt: row.heartbeat_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    agentId: row.agent_id,
    agentName,
    missionId: row.mission_id,
    scheduledTaskId: row.scheduled_task_id,
    createdAt: row.created_at,
  };
}

const toLog = (row: Tables<"job_logs">): JobLog => ({
  id: row.id,
  at: row.at,
  level: row.level as JobLog["level"],
  step: row.step,
  message: row.message,
  data: asRecord(row.data),
});

const toPolicy = (row: Tables<"job_policies">): JobPolicy => ({
  kind: row.kind as JobPolicy["kind"],
  title: row.title,
  description: row.description,
  isEnabled: row.is_enabled,
  retryEnabled: row.retry_enabled,
  maxAttempts: row.max_attempts,
  backoffSeconds: row.backoff_seconds,
  backoffFactor: Number(row.backoff_factor),
  maxBackoffSeconds: row.max_backoff_seconds,
  timeoutSeconds: row.timeout_seconds,
  heartbeatTimeoutSeconds: row.heartbeat_timeout_seconds,
  notifyOnFailure: row.notify_on_failure,
});

const toTask = (row: Tables<"scheduled_tasks">): ScheduledTask => ({
  id: row.id,
  name: row.name,
  kind: row.kind as ScheduledTask["kind"],
  payload: asRecord(row.payload),
  frequency: row.frequency as ScheduledTask["frequency"],
  intervalMinutes: row.interval_minutes,
  weekday: row.weekday,
  monthDay: row.month_day,
  runTime: row.run_time.slice(0, 5),
  timezone: row.timezone,
  isEnabled: row.is_enabled,
  nextRunAt: row.next_run_at,
  lastRunAt: row.last_run_at,
  lastStatus: row.last_status as ScheduledTask["lastStatus"],
  lastJobId: row.last_job_id,
  consecutiveFailures: row.consecutive_failures,
  createdAt: row.created_at,
});

/**
 * File de traitement, planificateur et surveillance.
 * - Avec un jeton utilisateur : lecture sous RLS (`jobs.read`) et gestion (`jobs.manage`).
 * - Avec la clé de service : les fonctions du moteur (prise en charge, battement, journal, fin).
 */
export interface JobStore {
  list(query: JobListQuery): Promise<JobList>;
  get(id: string): Promise<JobDetail | null>;
  enqueue(input: JobEnqueue): Promise<string>;
  cancel(id: string): Promise<void>;
  retry(id: string): Promise<void>;

  listPolicies(): Promise<JobPolicy[]>;
  getPolicy(kind: string): Promise<JobPolicy | null>;
  savePolicy(kind: string, update: JobPolicyUpdate): Promise<void>;

  listTasks(): Promise<ScheduledTask[]>;
  saveTask(id: string | null, input: ScheduledTaskInput): Promise<string>;
  setTaskEnabled(id: string, enabled: boolean): Promise<void>;
  deleteTask(id: string): Promise<void>;
  runTaskNow(id: string): Promise<string>;
  tick(): Promise<SchedulerTick>;

  runtimeOverview(): Promise<AgentRuntime[]>;
  engineAlive(): Promise<boolean>;
  consistency(): Promise<ConsistencyReport>;
  evaluateIndicator(
    indicator: string,
    operator: "gt" | "lt",
    threshold: number,
  ): Promise<{ value: number | null; breached: boolean }>;

  // --- Moteur (clé de service) ---
  claim(worker: string, kinds?: string[]): Promise<Job | null>;
  heartbeat(id: string, worker: string): Promise<boolean>;
  log(
    id: string,
    level: "info" | "warn" | "error",
    step: string,
    message: string,
    data?: Record<string, unknown>,
  ): Promise<void>;
  complete(id: string, worker: string, result: Record<string, unknown>): Promise<boolean>;
  fail(id: string, worker: string, error: string, retryable: boolean): Promise<string>;
  beat(worker: string, info?: Record<string, unknown>): Promise<void>;
}

export function createJobStore(client: TypedSupabaseClient): JobStore {
  const agentNames = async (ids: string[]): Promise<Map<string, string>> => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = unwrap(await client.from("agents").select("id, display_name").in("id", unique));
    return new Map((rows ?? []).map((row) => [row.id, row.display_name]));
  };

  const countStatus = async (status: string, sinceHours?: number): Promise<number> => {
    let query = client
      .from("jobs")
      .select("id", { count: "exact", head: true })
      .eq("status", status);
    if (sinceHours) {
      query = query.gte("created_at", new Date(Date.now() - sinceHours * 3_600_000).toISOString());
    }
    const result = await query;
    if (result.error) unwrap(result);
    return result.count ?? 0;
  };

  const engineAlive = async (): Promise<boolean> => {
    const since = new Date(Date.now() - ENGINE_ALIVE_SECONDS * 1000).toISOString();
    const result = await client
      .from("engine_heartbeats")
      .select("worker", { count: "exact", head: true })
      .gte("beat_at", since);
    if (result.error) unwrap(result);
    return (result.count ?? 0) > 0;
  };

  return {
    async list(query) {
      let request = client
        .from("jobs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(query.limit);
      if (query.status) request = request.eq("status", query.status);
      if (query.kind) request = request.eq("kind", query.kind);
      if (query.agentId) request = request.eq("agent_id", query.agentId);
      const rows = unwrap(await request) ?? [];
      const names = await agentNames(rows.flatMap((row) => (row.agent_id ? [row.agent_id] : [])));
      const [queued, running, succeeded, failed, cancelled, alive] = await Promise.all([
        countStatus("queued"),
        countStatus("running"),
        countStatus("succeeded", 24),
        countStatus("failed", 24),
        countStatus("cancelled", 24),
        engineAlive(),
      ]);
      const counts: JobCounts = { queued, running, succeeded, failed, cancelled };
      return {
        items: rows.map((row) =>
          toJob(row, row.agent_id ? (names.get(row.agent_id) ?? null) : null),
        ),
        counts,
        engineAlive: alive,
      };
    },

    async get(id) {
      const row = unwrap(await client.from("jobs").select("*").eq("id", id).maybeSingle());
      if (!row) return null;
      const names = await agentNames(row.agent_id ? [row.agent_id] : []);
      const logs = unwrap(
        await client.from("job_logs").select("*").eq("job_id", id).order("id").limit(500),
      );
      return {
        job: toJob(row, row.agent_id ? (names.get(row.agent_id) ?? null) : null),
        logs: (logs ?? []).map(toLog),
      };
    },

    async enqueue(input) {
      const id = unwrap(
        await client.rpc("job_enqueue", {
          p_kind: input.kind,
          p_title: input.title,
          p_payload: input.payload as Json,
          p_priority: input.priority,
          ...(input.agentId ? { p_agent_id: input.agentId } : {}),
          ...(input.missionId ? { p_mission_id: input.missionId } : {}),
        }),
      );
      return id as string;
    },
    async cancel(id) {
      unwrap(await client.rpc("job_cancel", { p_id: id }));
    },
    async retry(id) {
      unwrap(await client.rpc("job_retry", { p_id: id }));
    },

    async listPolicies() {
      const rows = unwrap(await client.from("job_policies").select("*").order("kind"));
      return (rows ?? []).map(toPolicy);
    },
    async getPolicy(kind) {
      const row = unwrap(
        await client.from("job_policies").select("*").eq("kind", kind).maybeSingle(),
      );
      return row ? toPolicy(row) : null;
    },
    async savePolicy(kind, update) {
      unwrap(await client.rpc("job_policy_save", { p_kind: kind, p_data: update as Json }));
    },

    async listTasks() {
      const rows = unwrap(
        await client.from("scheduled_tasks").select("*").order("created_at", { ascending: false }),
      );
      return (rows ?? []).map(toTask);
    },
    async saveTask(id, input) {
      return unwrap(
        await client.rpc("scheduled_task_save", { p_id: id, p_data: input as unknown as Json }),
      ) as string;
    },
    async setTaskEnabled(id, enabled) {
      unwrap(await client.rpc("scheduled_task_set_enabled", { p_id: id, p_enabled: enabled }));
    },
    async deleteTask(id) {
      unwrap(await client.rpc("scheduled_task_delete", { p_id: id }));
    },
    async runTaskNow(id) {
      return unwrap(await client.rpc("scheduled_task_run_now", { p_id: id })) as string;
    },
    async tick() {
      return schedulerTickSchema.parse(unwrap(await client.rpc("scheduler_tick")));
    },

    async runtimeOverview() {
      const raw = unwrap(await client.rpc("agent_runtime_overview"));
      return agentRuntimeSchema.array().parse(raw ?? []);
    },
    engineAlive,
    async consistency() {
      return consistencyReportSchema.parse(unwrap(await client.rpc("consistency_check")));
    },
    async evaluateIndicator(indicator, operator, threshold) {
      const raw = asRecord(
        unwrap(
          await client.rpc("indicator_evaluate", {
            p_indicator: indicator,
            p_operator: operator,
            p_threshold: threshold,
          }),
        ),
      );
      return {
        value: raw.value === null || raw.value === undefined ? null : Number(raw.value),
        breached: raw.breached === true,
      };
    },

    async claim(worker, kinds) {
      const raw = unwrap(
        await client.rpc("job_claim", { p_worker: worker, ...(kinds ? { p_kinds: kinds } : {}) }),
      );
      if (raw === null || raw === undefined) return null;
      const job = toJob(raw as unknown as JobRow);
      const names = await agentNames(job.agentId ? [job.agentId] : []);
      return { ...job, agentName: job.agentId ? (names.get(job.agentId) ?? null) : null };
    },
    async heartbeat(id, worker) {
      return unwrap(await client.rpc("job_heartbeat", { p_id: id, p_worker: worker })) === true;
    },
    async log(id, level, step, message, data = {}) {
      unwrap(
        await client.rpc("job_log_add", {
          p_id: id,
          p_level: level,
          p_step: step,
          p_message: message,
          p_data: data as Json,
        }),
      );
    },
    async complete(id, worker, result) {
      return (
        unwrap(
          await client.rpc("job_complete", {
            p_id: id,
            p_worker: worker,
            p_result: result as Json,
          }),
        ) === true
      );
    },
    async fail(id, worker, error, retryable) {
      return unwrap(
        await client.rpc("job_fail", {
          p_id: id,
          p_worker: worker,
          p_error: error,
          p_retryable: retryable,
        }),
      ) as string;
    },
    async beat(worker, info = {}) {
      unwrap(await client.rpc("engine_beat", { p_worker: worker, p_info: info as Json }));
    },
  };
}

/** Outil connu du registre (nom, capacité, effet) : seules ces capacités figurent dans la matrice. */
export interface ToolInfo {
  capability: string;
  name: string;
  title: string;
  description: string;
  effect: "read" | "write";
}

/** Registre des outils autorisés par agent : lecture de la matrice, octroi, révocation, contraintes. */
export interface ToolMatrixStore {
  matrix(tools: ToolInfo[]): Promise<ToolMatrix>;
  /** Accorde ou retire un outil ; renvoie faux si la capacité ou l'agent n'existe pas. */
  setAccess(agentId: string, capability: string, granted: boolean): Promise<boolean>;
  /** Remplace le périmètre (contraintes) d'une autorisation active ; faux si l'agent n'a pas l'outil. */
  setConstraints(
    agentId: string,
    capability: string,
    constraints: Record<string, unknown>,
  ): Promise<boolean>;
}

export function createToolMatrixStore(
  client: TypedSupabaseClient,
  userId: string,
): ToolMatrixStore {
  const capabilityId = async (slug: string): Promise<string | null> => {
    const row = unwrap(
      await client.from("capabilities").select("id").eq("slug", slug).maybeSingle(),
    );
    return row?.id ?? null;
  };
  return {
    async matrix(tools) {
      const slugs = tools.map((tool) => tool.capability);
      const [capabilities, agents, grants] = await Promise.all([
        client.from("capabilities").select("id, slug").in("slug", slugs).then(unwrap),
        client
          .from("agents")
          .select("id, display_name, title, autonomy_level, status, departments(name)")
          .neq("status", "retired")
          .order("display_name")
          .then(unwrap),
        client
          .from("agent_permissions")
          .select("agent_id, capability_id, authorization_level, expires_at, constraints")
          .is("revoked_at", null)
          .then(unwrap),
      ]);
      const slugById = new Map((capabilities ?? []).map((row) => [row.id, row.slug]));
      const grantsByAgent = new Map<
        string,
        Map<string, typeof grants extends (infer R)[] | null ? R : never>
      >();
      for (const grant of grants ?? []) {
        const slug = slugById.get(grant.capability_id);
        if (!slug) continue;
        const map = grantsByAgent.get(grant.agent_id) ?? new Map();
        map.set(slug, grant);
        grantsByAgent.set(grant.agent_id, map);
      }
      const level = (value: number): 1 | 2 | 3 => (value === 1 || value === 3 ? value : 2);
      return {
        tools: tools.map((tool) => ({ ...tool })),
        agents: (agents ?? []).map((agent) => {
          const mine = grantsByAgent.get(agent.id);
          const departments = agent.departments as { name: string } | { name: string }[] | null;
          const cells: ToolMatrix["agents"][number]["cells"] = {};
          for (const tool of tools) {
            const grant = mine?.get(tool.capability);
            cells[tool.capability] = grant
              ? {
                  granted: true,
                  level: level(grant.authorization_level),
                  expiresAt: grant.expires_at,
                  constraints: asRecord(grant.constraints),
                }
              : { granted: false, level: null, expiresAt: null, constraints: {} };
          }
          return {
            agentId: agent.id,
            name: agent.display_name,
            title: agent.title,
            departmentName: Array.isArray(departments)
              ? (departments[0]?.name ?? null)
              : (departments?.name ?? null),
            autonomyLevel: level(agent.autonomy_level),
            cells,
          };
        }),
      };
    },

    async setAccess(agentId, capability, granted) {
      const id = await capabilityId(capability);
      if (!id) return false;
      if (!granted) {
        unwrap(
          await client
            .from("agent_permissions")
            .update({ revoked_at: new Date().toISOString(), revoked_by_user_id: userId })
            .eq("agent_id", agentId)
            .eq("capability_id", id)
            .is("revoked_at", null),
        );
        return true;
      }
      const existing = unwrap(
        await client
          .from("agent_permissions")
          .select("id")
          .eq("agent_id", agentId)
          .eq("capability_id", id)
          .is("revoked_at", null)
          .maybeSingle(),
      );
      if (existing) return true;
      const cap = unwrap(
        await client
          .from("capabilities")
          .select("default_authorization_level")
          .eq("id", id)
          .maybeSingle(),
      );
      unwrap(
        await client.from("agent_permissions").insert({
          agent_id: agentId,
          capability_id: id,
          authorization_level: cap?.default_authorization_level ?? 2,
          granted_by_user_id: userId,
        }),
      );
      return true;
    },

    async setConstraints(agentId, capability, constraints) {
      const id = await capabilityId(capability);
      if (!id) return false;
      const rows = unwrap(
        await client
          .from("agent_permissions")
          .update({ constraints: constraints as NonNullable<Json> })
          .eq("agent_id", agentId)
          .eq("capability_id", id)
          .is("revoked_at", null)
          .select("id"),
      );
      return (rows ?? []).length > 0;
    },
  };
}
