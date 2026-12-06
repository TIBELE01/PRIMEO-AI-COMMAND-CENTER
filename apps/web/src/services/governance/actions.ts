"use server";

import {
  aiPriceWriteSchema,
  approvalDecisionSchema,
  approvalPolicyWriteSchema,
  auditQuerySchema,
  idParamsSchema,
  knowledgeSearchQuerySchema,
  toolLimitWriteSchema,
  toolSimulationInputSchema,
  type AiCostsOverview,
  type ApprovalDecision,
  type ApprovalDecisionResult,
  type ApprovalList,
  type ApprovalPolicyWrite,
  type ApprovalRules,
  type AuditIntegrity,
  type AuditList,
  type AuditQuery,
  type KnowledgeHitView,
  type ToolLog,
  type ToolSimulationResult,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

const invalid = (message: string): ActionResult<never> => ({ ok: false, message });

function firstIssue(error: z.ZodError): ActionResult<never> {
  const issue = error.issues[0];
  return {
    ok: false,
    message: issue?.message ?? "Informations invalides.",
    ...(issue?.path[0] ? { fieldErrors: { [String(issue.path[0])]: issue.message } } : {}),
  };
}

// ------------------------------------------------------------------ Validations et escalades
export async function refreshApprovalsAction(
  status: "pending" | "decided" | "all",
): Promise<ActionResult<ApprovalList>> {
  return runAction("approvals", "Actualisation impossible.", () => api.fetchApprovals(status));
}

export async function decideApprovalAction(
  id: string,
  input: ApprovalDecision,
): Promise<ActionResult<ApprovalDecisionResult>> {
  if (!idParamsSchema.safeParse({ id }).success) return invalid("Demande invalide.");
  const parsed = approvalDecisionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("approvals", "Impossible d'enregistrer la décision.", () =>
    api.decideApproval(id, parsed.data),
  );
  if (result.ok) {
    revalidatePath("/approvals");
    revalidatePath("/missions");
  }
  return result;
}

export async function refreshApprovalRulesAction(): Promise<ActionResult<ApprovalRules>> {
  return runAction("approvals", "Actualisation impossible.", () => api.fetchApprovalRules());
}

export async function saveApprovalPolicyAction(
  capability: string,
  input: ApprovalPolicyWrite,
): Promise<ActionResult<unknown>> {
  if (!/^[a-z][a-z0-9._-]{1,79}$/.test(capability)) return invalid("Capacité invalide.");
  const parsed = approvalPolicyWriteSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("approvals", "Impossible d'enregistrer la règle.", () =>
    api.saveApprovalPolicy(capability, parsed.data),
  );
  if (result.ok) revalidatePath("/approvals");
  return result;
}

export async function deleteApprovalPolicyAction(
  capability: string,
): Promise<ActionResult<unknown>> {
  if (!/^[a-z][a-z0-9._-]{1,79}$/.test(capability)) return invalid("Capacité invalide.");
  const result = await runAction("approvals", "Impossible de supprimer la règle.", () =>
    api.deleteApprovalPolicy(capability),
  );
  if (result.ok) revalidatePath("/approvals");
  return result;
}

// ------------------------------------------------------------------ Audit de sécurité
export async function refreshAuditAction(query: AuditQuery): Promise<ActionResult<AuditList>> {
  const parsed = auditQuerySchema.safeParse(query);
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction("audit", "Actualisation impossible.", () => api.fetchAuditEvents(parsed.data));
}

export async function verifyAuditAction(): Promise<ActionResult<AuditIntegrity>> {
  return runAction("audit", "La vérification a échoué.", () => api.fetchAuditIntegrity());
}

// ------------------------------------------------------------------ Outils
export async function refreshToolLogAction(
  query: Record<string, string | number>,
): Promise<ActionResult<ToolLog>> {
  return runAction("tool-log", "Actualisation impossible.", () => api.fetchToolLog(query));
}

export async function saveToolLimitAction(
  capability: string,
  input: { maxPerMinute: number; maxPerHour: number; isEnabled: boolean },
): Promise<ActionResult<unknown>> {
  if (!/^[a-z][a-z0-9._-]{1,79}$/.test(capability)) return invalid("Outil invalide.");
  const parsed = toolLimitWriteSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("tool-log", "Impossible d'enregistrer la limite.", () =>
    api.saveToolLimit(capability, parsed.data),
  );
  if (result.ok) revalidatePath("/operations/tool-log");
  return result;
}

export async function simulateToolAction(input: {
  agentId: string;
  tool: string;
  arguments: Record<string, unknown>;
}): Promise<ActionResult<ToolSimulationResult>> {
  const parsed = toolSimulationInputSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction("tool-log", "La simulation a échoué.", () => api.simulateTool(parsed.data));
}

// ------------------------------------------------------------------ Mémoire longue durée
export async function searchKnowledgeAction(
  q: string,
  agentId?: string,
): Promise<ActionResult<KnowledgeHitView[]>> {
  const parsed = knowledgeSearchQuerySchema.safeParse({ q, agentId });
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction(
    "knowledge",
    "La recherche a échoué.",
    async () => (await api.searchKnowledge(parsed.data.q, parsed.data.agentId)).items,
  );
}

export async function reindexKnowledgeAction(): Promise<ActionResult<{ jobId: string }>> {
  const result = await runAction("knowledge", "Impossible de lancer l'indexation.", () =>
    api.reindexKnowledge(),
  );
  if (result.ok) revalidatePath("/operations/knowledge");
  return result;
}

// ------------------------------------------------------------------ Coûts IA
export async function refreshCostsAction(days: number): Promise<ActionResult<AiCostsOverview>> {
  if (!Number.isInteger(days) || days < 1 || days > 366) return invalid("Période invalide.");
  return runAction("costs", "Actualisation impossible.", () => api.fetchCosts(days));
}

export async function savePriceAction(input: {
  provider: string;
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
  note?: string | undefined;
}): Promise<ActionResult<unknown>> {
  const parsed = aiPriceWriteSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("costs", "Impossible d'enregistrer le tarif.", () =>
    api.savePrice(parsed.data),
  );
  if (result.ok) revalidatePath("/operations/costs");
  return result;
}
