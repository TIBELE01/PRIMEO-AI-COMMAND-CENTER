"use server";

import {
  idParamsSchema,
  jobDetailSchema,
  jobListQuerySchema,
  jobListSchema,
  jobPolicyUpdateSchema,
  jobKindSchema,
  orchestrationRequestSchema,
  scheduledTaskInputSchema,
  toolConstraintsSchema,
  type JobDetail,
  type JobList,
  type JobListQuery,
  type JobPolicyUpdate,
  type OrchestrationRequest,
  type ScheduledTaskInput,
  type ToolConstraints,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

const invalid = (message: string): ActionResult<never> => ({ ok: false, message });
const validId = (id: string) => idParamsSchema.safeParse({ id }).success;

function firstIssue(error: z.ZodError): ActionResult<never> {
  const issue = error.issues[0];
  return {
    ok: false,
    message: issue?.message ?? "Informations invalides.",
    ...(issue?.path[0] ? { fieldErrors: { [String(issue.path[0])]: issue.message } } : {}),
  };
}

// ------------------------------------------------------------------ Lecture en direct (interrogation régulière)
export async function refreshJobsAction(
  query: Partial<JobListQuery>,
): Promise<ActionResult<JobList>> {
  const parsed = jobListQuerySchema.safeParse(query);
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction("operations", "Actualisation impossible.", async () =>
    jobListSchema.parse(await api.fetchJobs(parsed.data)),
  );
}

export async function refreshJobAction(id: string): Promise<ActionResult<JobDetail>> {
  if (!validId(id)) return invalid("Traitement invalide.");
  return runAction("operations", "Actualisation impossible.", async () =>
    jobDetailSchema.parse(await api.fetchJob(id)),
  );
}

export async function refreshAgentRuntimeAction() {
  return runAction("operations", "Actualisation impossible.", () => api.fetchAgentRuntime());
}

// ------------------------------------------------------------------ Traitements
export async function submitRequestAction(
  input: OrchestrationRequest,
): Promise<ActionResult<{ id: string }>> {
  const parsed = orchestrationRequestSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("operations", "Impossible de lancer ce traitement.", () =>
    api.submitRequest(parsed.data),
  );
  if (result.ok) revalidatePath("/operations");
  return result;
}

export async function cancelJobAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Traitement invalide.");
  const result = await runAction("operations", "Impossible d'annuler ce traitement.", () =>
    api.cancelJob(id),
  );
  if (result.ok) revalidatePath("/operations");
  return result;
}

export async function retryJobAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Traitement invalide.");
  const result = await runAction("operations", "Impossible de relancer ce traitement.", () =>
    api.retryJob(id),
  );
  if (result.ok) revalidatePath("/operations");
  return result;
}

// ------------------------------------------------------------------ Politiques
export async function savePolicyAction(
  kind: string,
  input: JobPolicyUpdate,
): Promise<ActionResult<unknown>> {
  if (!jobKindSchema.safeParse(kind).success) return invalid("Type de traitement invalide.");
  const parsed = jobPolicyUpdateSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("operations", "Impossible d'enregistrer la politique.", () =>
    api.savePolicy(kind, parsed.data),
  );
  if (result.ok) revalidatePath("/operations/policies");
  return result;
}

// ------------------------------------------------------------------ Planificateur
export async function saveTaskAction(
  id: string | null,
  input: ScheduledTaskInput,
): Promise<ActionResult<{ id: string }>> {
  if (id !== null && !validId(id)) return invalid("Tâche invalide.");
  const parsed = scheduledTaskInputSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("operations", "Impossible d'enregistrer cette tâche.", () =>
    api.saveTask(id, parsed.data),
  );
  if (result.ok) revalidatePath("/operations/scheduler");
  return result;
}

export async function setTaskEnabledAction(
  id: string,
  enabled: boolean,
): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Tâche invalide.");
  const result = await runAction("operations", "Impossible de modifier cette tâche.", () =>
    api.setTaskEnabled(id, enabled),
  );
  if (result.ok) revalidatePath("/operations/scheduler");
  return result;
}

export async function runTaskAction(id: string): Promise<ActionResult<{ id: string }>> {
  if (!validId(id)) return invalid("Tâche invalide.");
  const result = await runAction("operations", "Impossible de lancer cette tâche.", () =>
    api.runTask(id),
  );
  if (result.ok) revalidatePath("/operations");
  return result;
}

export async function deleteTaskAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Tâche invalide.");
  const result = await runAction("operations", "Impossible de supprimer cette tâche.", () =>
    api.deleteTask(id),
  );
  if (result.ok) revalidatePath("/operations/scheduler");
  return result;
}

// ------------------------------------------------------------------ Périmètre d'outils
export async function setToolAccessAction(
  agentId: string,
  capability: string,
  granted: boolean,
): Promise<ActionResult<null>> {
  if (!validId(agentId) || !/^[a-z][a-z0-9._-]{1,79}$/.test(capability))
    return invalid("Outil invalide.");
  const result = await runAction("operations", "Impossible de modifier cette autorisation.", () =>
    api.setToolAccess(agentId, capability, granted),
  );
  if (result.ok) revalidatePath("/operations/tools");
  return result;
}

export async function setToolConstraintsAction(
  agentId: string,
  capability: string,
  input: ToolConstraints,
): Promise<ActionResult<null>> {
  if (!validId(agentId) || !/^[a-z][a-z0-9._-]{1,79}$/.test(capability))
    return invalid("Outil invalide.");
  const parsed = toolConstraintsSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("operations", "Impossible d'enregistrer ce périmètre.", () =>
    api.setToolConstraints(agentId, capability, parsed.data),
  );
  if (result.ok) revalidatePath("/operations/tools");
  return result;
}
