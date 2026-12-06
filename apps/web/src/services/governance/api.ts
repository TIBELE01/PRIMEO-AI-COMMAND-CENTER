import "server-only";

import {
  aiCostsOverviewSchema,
  approvalDecisionResultSchema,
  approvalListSchema,
  approvalRulesSchema,
  auditIntegritySchema,
  auditListSchema,
  knowledgeSearchSchema,
  knowledgeStatsSchema,
  missionCoordinationSchema,
  toolLogSchema,
  toolSimulationResultSchema,
  type ApprovalDecision,
  type ApprovalPolicyWrite,
  type AuditExportRecord,
  type AuditFilters,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const ok = z.object({ ok: z.literal(true) });

export const fetchApprovals = (status: "pending" | "decided" | "all" = "pending") =>
  callApi("/approvals", { schema: approvalListSchema, query: { status, limit: 50 } });
export const decideApproval = (id: string, body: ApprovalDecision) =>
  callApi(`/approvals/${id}/decision`, {
    schema: approvalDecisionResultSchema,
    method: "POST",
    body,
  });

export const fetchApprovalRules = () => callApi("/approval-rules", { schema: approvalRulesSchema });
export const saveApprovalPolicy = (capability: string, body: ApprovalPolicyWrite) =>
  callApi(`/approval-rules/${encodeURIComponent(capability)}`, {
    schema: ok,
    method: "PUT",
    body,
  });
export const deleteApprovalPolicy = (capability: string) =>
  callApi(`/approval-rules/${encodeURIComponent(capability)}`, { schema: ok, method: "DELETE" });

export const fetchAuditEvents = (query: AuditFilters & { limit?: number; offset?: number } = {}) =>
  callApi("/audit/events", {
    schema: auditListSchema,
    query: Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== undefined && value !== ""),
    ) as Record<string, string | number>,
  });
export const fetchAuditIntegrity = () =>
  callApi("/audit/integrity", { schema: auditIntegritySchema });
export const recordAuditExport = (body: AuditExportRecord) =>
  callApi("/audit/exports", { schema: ok, method: "POST", body });

export const fetchToolLog = (query: Record<string, string | number> = {}) =>
  callApi("/tool-log", { schema: toolLogSchema, query });
export const saveToolLimit = (
  capability: string,
  body: { maxPerMinute: number; maxPerHour: number; isEnabled: boolean },
) =>
  callApi(`/tool-limits/${encodeURIComponent(capability)}`, {
    schema: ok,
    method: "PUT",
    body,
  });
export const simulateTool = (body: {
  agentId: string;
  tool: string;
  arguments: Record<string, unknown>;
}) => callApi("/tool-simulations", { schema: toolSimulationResultSchema, method: "POST", body });

export const searchKnowledge = (q: string, agentId?: string) =>
  callApi("/knowledge/search", {
    schema: knowledgeSearchSchema,
    query: { q, limit: 8, ...(agentId ? { agentId } : {}) },
  });
export const fetchKnowledgeStats = () =>
  callApi("/knowledge/stats", { schema: knowledgeStatsSchema });
export const reindexKnowledge = () =>
  callApi("/knowledge/reindex", { schema: z.object({ jobId: z.uuid() }), method: "POST" });

export const fetchCoordination = (missionId: string) =>
  callApi(`/missions/${missionId}/coordination`, { schema: missionCoordinationSchema });

export const fetchCosts = (days = 30) =>
  callApi("/costs", { schema: aiCostsOverviewSchema, query: { days } });
export const savePrice = (body: {
  provider: string;
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
  note?: string | undefined;
}) => callApi("/costs/prices", { schema: ok, method: "PUT", body });
