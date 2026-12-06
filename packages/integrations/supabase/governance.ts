import type {
  AiCostsOverview,
  Approval,
  ApprovalDecision,
  ApprovalDecisionResult,
  ApprovalList,
  ApprovalPolicyWrite,
  ApprovalRules,
  ApprovalVote,
  AuditFilters,
  AuditIntegrity,
  AuditList,
  MissionCoordination,
  ToolExecution,
  ToolLimit,
  ToolLog,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { callRpc } from "./agent-runtime";
import { unwrap } from "./query";

type Row = Record<string, unknown>;
type UntypedFrom = {
  from(table: string): {
    select(columns: string): UntypedQuery;
  };
};
interface UntypedQuery extends PromiseLike<{ data: unknown; error: unknown }> {
  eq(column: string, value: unknown): UntypedQuery;
  in(column: string, values: unknown[]): UntypedQuery;
  order(column: string, options?: { ascending: boolean }): UntypedQuery;
  limit(count: number): UntypedQuery;
  gte(column: string, value: unknown): UntypedQuery;
}

const select = (client: TypedSupabaseClient, table: string, columns: string): UntypedQuery =>
  (client as unknown as UntypedFrom).from(table).select(columns);

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const rec = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function toApproval(row: Row, votes: ApprovalVote[] = []): Approval {
  const action = rec(row.proposed_action);
  const escalation = action.type === "escalation";
  const result = rec(row.execution_result);
  return {
    id: String(row.id),
    reference: String(row.reference),
    kind: escalation ? "escalation" : "action",
    blockerKind: escalation ? str(action.kind) : null,
    status: row.status as Approval["status"],
    title: String(row.title),
    summary: String(row.summary),
    question: escalation ? str(action.question) : str(row.rationale),
    options: Array.isArray(action.options)
      ? action.options.filter((o): o is string => typeof o === "string")
      : [],
    agentId: String(row.requested_by_agent_id),
    agentName: str(rec(row.agents).display_name) ?? "Agent",
    missionId: str(row.mission_id),
    missionReference: str(rec(row.missions).reference),
    capability: str(rec(row.capabilities).slug),
    actionTool: str(action.tool),
    proposedAction: action,
    level: row.authorization_level === 3 ? 3 : 2,
    urgency: (str(row.urgency) as Approval["urgency"] | null) ?? "normal",
    recommendation: str(row.recommendation),
    recommendedDecision: str(row.recommended_decision) as Approval["recommendedDecision"],
    recommendationSource:
      (str(row.recommendation_source) as Approval["recommendationSource"]) ?? "none",
    requiredApprovals: typeof row.required_approvals === "number" ? row.required_approvals : 1,
    designatedUserId: str(row.designated_user_id),
    designatedUserName: str(rec(row.designated).full_name),
    votes,
    decisionComment: str(row.decision_comment),
    decidedAt: str(row.decided_at),
    executedAt: str(row.executed_at),
    executionSummary: str(result.summary),
    executionError: str(row.execution_error),
    createdAt: String(row.created_at),
  };
}

const APPROVAL_COLUMNS =
  "id, reference, status, title, summary, rationale, proposed_action, requested_by_agent_id, mission_id, decision_comment, decided_at, created_at, authorization_level, urgency, recommendation, recommended_decision, recommendation_source, required_approvals, designated_user_id, execution_result, execution_error, executed_at, agents:requested_by_agent_id(display_name), missions:mission_id(reference), capabilities:capability_id(slug), designated:designated_user_id(full_name)";

export interface GovernanceStore {
  listApprovals(query: {
    status: "pending" | "decided" | "all";
    limit: number;
  }): Promise<ApprovalList>;
  decideApproval(id: string, input: ApprovalDecision): Promise<ApprovalDecisionResult>;
  approvalRules(): Promise<ApprovalRules>;
  saveApprovalPolicy(capability: string, input: ApprovalPolicyWrite): Promise<void>;
  deleteApprovalPolicy(capability: string): Promise<void>;
  auditEvents(query: AuditFilters & { limit: number; offset: number }): Promise<AuditList>;
  auditIntegrity(): Promise<AuditIntegrity>;
  recordAuditExport(input: {
    format: "csv" | "json";
    filters: Record<string, unknown>;
    rows: number;
    sha256: string;
    truncated: boolean;
  }): Promise<void>;
  toolLog(query: {
    status?: string | undefined;
    agentId?: string | undefined;
    mode?: string | undefined;
    limit: number;
  }): Promise<ToolLog>;
  saveToolLimit(
    capability: string,
    input: { maxPerMinute: number; maxPerHour: number; isEnabled: boolean },
  ): Promise<void>;
  missionCoordination(missionId: string): Promise<MissionCoordination>;
  knowledgeStats(): Promise<{
    sources: number;
    chunks: number;
    lastIndexedAt: string | null;
    byType: Record<string, number>;
  }>;
  costsOverview(days: number): Promise<AiCostsOverview>;
  savePrice(input: {
    provider: string;
    model: string;
    inputPerMillion: number;
    outputPerMillion: number;
    note?: string | undefined;
  }): Promise<void>;
}

/** Validation des demandes et escalades, journal des outils, coordination et coûts IA (migration P56–P60). */
export function createGovernanceStore(
  client: TypedSupabaseClient,
  toolByCapability: (capability: string) => string | null = () => null,
): GovernanceStore {
  return {
    async listApprovals({ status, limit }) {
      let query = select(client, "approval_requests", APPROVAL_COLUMNS);
      if (status === "pending") query = query.eq("status", "pending");
      if (status === "decided")
        query = query.in("status", ["approved", "rejected", "changes_requested", "executed"]);
      const rows = unwrap(
        (await query.order("created_at", { ascending: false }).limit(limit)) as never,
      ) as Row[];
      const pending = unwrap(
        (await select(client, "approval_requests", "id").eq("status", "pending")) as never,
      ) as Row[];
      const ids = rows.map((row) => String(row.id));
      const voteRows =
        ids.length === 0
          ? []
          : (unwrap(
              (await select(
                client,
                "approval_decisions",
                "approval_id, user_id, decision, comment, decided_at, users:user_id(full_name)",
              )
                .in("approval_id", ids)
                .order("decided_at", { ascending: true })) as never,
            ) as Row[]);
      const votesBy = new Map<string, ApprovalVote[]>();
      for (const vote of voteRows) {
        const list = votesBy.get(String(vote.approval_id)) ?? [];
        list.push({
          userId: String(vote.user_id),
          userName: str(rec(vote.users).full_name) ?? "Utilisateur",
          decision: vote.decision as ApprovalVote["decision"],
          comment: str(vote.comment),
          decidedAt: String(vote.decided_at),
        });
        votesBy.set(String(vote.approval_id), list);
      }
      return {
        items: rows.map((row) => toApproval(row, votesBy.get(String(row.id)) ?? [])),
        pendingCount: pending.length,
      };
    },

    async approvalRules() {
      return callRpc<ApprovalRules>(client, "approval_rules", {});
    },

    async saveApprovalPolicy(capability, input) {
      await callRpc(client, "approval_policy_save", {
        p_capability: capability,
        p_required: input.requiredApprovals,
        p_designated: input.designatedUserId,
        p_note: input.note,
      });
    },

    async deleteApprovalPolicy(capability) {
      await callRpc(client, "approval_policy_delete", { p_capability: capability });
    },

    async auditEvents(query) {
      const raw = await callRpc<{ total: number; items: Row[] }>(client, "audit_events", {
        p_from: query.from ?? null,
        p_to: query.to ?? null,
        p_agent_id: query.agentId ?? null,
        p_actor_type: query.actorType ?? null,
        p_action: query.action ?? null,
        p_outcome: query.outcome ?? null,
        p_decision: query.decision ?? null,
        p_level: query.level ?? null,
        p_mission_id: query.missionId ?? null,
        p_approval_id: query.approvalId ?? null,
        p_search: query.q ?? null,
        p_limit: query.limit,
        p_offset: query.offset,
      });
      return {
        total: Number(raw.total),
        items: raw.items.map((row) => ({
          id: String(row.event_id),
          occurredAt: String(row.occurred_at),
          source: row.source === "tool" ? ("tool" as const) : ("activity" as const),
          actorType: String(row.actor_type),
          actorId: str(row.actor_id),
          actorName: String(row.actor_name ?? ""),
          action: String(row.action),
          outcome: String(row.outcome),
          decision: str(row.decision),
          justification: str(row.justification),
          level: typeof row.level === "number" ? row.level : null,
          missionId: str(row.mission_id),
          missionReference: str(row.mission_reference),
          approvalId: str(row.approval_id),
          approvalReference: str(row.approval_reference),
          details: rec(row.details),
          rowHash: str(row.row_hash),
        })),
      };
    },

    async auditIntegrity() {
      return callRpc<AuditIntegrity>(client, "audit_verify_chain", {});
    },

    async recordAuditExport(input) {
      await callRpc(client, "audit_record_export", {
        p_format: input.format,
        p_filters: input.filters,
        p_rows: input.rows,
        p_sha256: input.sha256,
        p_truncated: input.truncated,
      });
    },

    async decideApproval(id, input) {
      return callRpc<ApprovalDecisionResult>(client, "approval_decide", {
        p_id: id,
        p_decision: input.decision,
        p_comment: input.comment ?? null,
      });
    },

    async toolLog({ status, agentId, mode, limit }) {
      let query = select(
        client,
        "tool_executions",
        "id, agent_id, mission_id, tool, capability, effect, mode, status, input, result_summary, error, duration_ms, created_at, agents:agent_id(display_name)",
      );
      if (status) query = query.eq("status", status);
      if (agentId) query = query.eq("agent_id", agentId);
      if (mode) query = query.eq("mode", mode);
      const rows = unwrap(
        (await query.order("id", { ascending: false }).limit(limit)) as never,
      ) as Row[];
      const items: ToolExecution[] = rows.map((row) => ({
        id: Number(row.id),
        agentId: str(row.agent_id),
        agentName: str(rec(row.agents).display_name),
        missionId: str(row.mission_id),
        tool: String(row.tool),
        capability: String(row.capability),
        effect: row.effect as "read" | "write",
        mode: row.mode as "dry_run" | "real",
        status: row.status as ToolExecution["status"],
        input: rec(row.input),
        resultSummary: str(row.result_summary),
        error: str(row.error),
        durationMs: typeof row.duration_ms === "number" ? row.duration_ms : null,
        createdAt: String(row.created_at),
      }));
      const limits = unwrap(
        (await select(
          client,
          "tool_limits",
          "capability, is_enabled, max_per_minute, max_per_hour",
        ).order("capability")) as never,
      ) as Row[];
      const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
      const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
      const recent = unwrap(
        (await select(client, "tool_executions", "capability, status, mode, created_at")
          .gte("created_at", dayAgo)
          .limit(5000)) as never,
      ) as Row[];
      const stats = new Map<string, { calls: number; denied: number }>();
      for (const row of recent) {
        const entry = stats.get(String(row.capability)) ?? { calls: 0, denied: 0 };
        if (row.status === "denied" || row.status === "rate_limited") entry.denied += 1;
        else if (row.mode === "real" && String(row.created_at) >= hourAgo) entry.calls += 1;
        stats.set(String(row.capability), entry);
      }
      return {
        items,
        limits: limits.map((row): ToolLimit => ({
          capability: String(row.capability),
          tool: toolByCapability(String(row.capability)),
          isEnabled: Boolean(row.is_enabled),
          maxPerMinute: Number(row.max_per_minute),
          maxPerHour: Number(row.max_per_hour),
          callsLastHour: stats.get(String(row.capability))?.calls ?? 0,
          deniedLastDay: stats.get(String(row.capability))?.denied ?? 0,
        })),
      };
    },

    async saveToolLimit(capability, input) {
      await callRpc(client, "tool_limit_save", {
        p_capability: capability,
        p_max_per_minute: input.maxPerMinute,
        p_max_per_hour: input.maxPerHour,
        p_enabled: input.isEnabled,
      });
    },

    missionCoordination: (missionId) =>
      callRpc<MissionCoordination>(client, "mission_coordination", {
        p_mission_id: missionId,
        p_agent_id: null,
      }),

    knowledgeStats: () => callRpc(client, "knowledge_stats"),

    costsOverview: (days) =>
      callRpc<AiCostsOverview>(client, "ai_costs_overview", { p_days: days }),

    async savePrice(input) {
      await callRpc(client, "ai_price_save", {
        p_provider: input.provider,
        p_model: input.model,
        p_input: input.inputPerMillion,
        p_output: input.outputPerMillion,
        p_note: input.note ?? null,
      });
    },
  };
}
