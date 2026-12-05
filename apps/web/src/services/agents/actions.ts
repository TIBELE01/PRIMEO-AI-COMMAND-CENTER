"use server";

import {
  agentCreateSchema,
  agentToolGrantSchema,
  agentUpdateSchema,
  idParamsSchema,
  memoryCreateSchema,
  objectiveCreateSchema,
  objectiveUpdateSchema,
  type Agent,
  type AgentCreateInput,
  type AgentTool,
  type AgentToolGrant,
  type AgentUpdate,
  type CompactionReport,
  type MemoryCreate,
  type MemoryEntry,
  type Objective,
  type ObjectiveCreate,
  type ObjectiveUpdate,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

const invalid = (message: string): ActionResult<never> => ({ ok: false, message });
const validId = (id: string) => idParamsSchema.safeParse({ id }).success;

function refresh(id?: string) {
  revalidatePath("/directors");
  if (id) revalidatePath(`/directors/${id}`);
}

/** Création : l'API valide à nouveau ; ici un contrôle rapide pour un retour immédiat. */
export async function createAgentAction(input: AgentCreateInput): Promise<ActionResult<Agent>> {
  const parsed = agentCreateSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      message: issue?.message ?? "Informations invalides.",
      ...(issue ? { fieldErrors: { [String(issue.path[0] ?? "")]: issue.message } } : {}),
    };
  }
  const result = await runAction("agents", "Impossible de créer ce directeur.", () =>
    api.createAgent(input),
  );
  if (result.ok) refresh();
  return result;
}

export async function updateAgentAction(
  id: string,
  patch: AgentUpdate,
): Promise<ActionResult<Agent>> {
  if (!validId(id)) return invalid("Agent invalide.");
  const parsed = agentUpdateSchema.safeParse(patch);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      message: issue?.message ?? "Informations invalides.",
      ...(issue?.path[0] ? { fieldErrors: { [String(issue.path[0])]: issue.message } } : {}),
    };
  }
  const result = await runAction("agents", "Impossible d'enregistrer les modifications.", () =>
    api.updateAgent(id, patch),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function deleteAgentAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Agent invalide.");
  const result = await runAction("agents", "Impossible de supprimer cet agent.", () =>
    api.deleteAgent(id),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function addObjectiveAction(
  id: string,
  input: ObjectiveCreate,
): Promise<ActionResult<Objective>> {
  if (!validId(id)) return invalid("Agent invalide.");
  const parsed = objectiveCreateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Objectif invalide.");
  const result = await runAction("agents", "Impossible d'ajouter cet objectif.", () =>
    api.createObjective(id, input),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function updateObjectiveAction(
  id: string,
  objectiveId: string,
  patch: ObjectiveUpdate,
): Promise<ActionResult<Objective>> {
  if (!validId(id) || !validId(objectiveId)) return invalid("Objectif invalide.");
  const parsed = objectiveUpdateSchema.safeParse(patch);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Objectif invalide.");
  const result = await runAction("agents", "Impossible de modifier cet objectif.", () =>
    api.updateObjective(id, objectiveId, patch),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function removeObjectiveAction(
  id: string,
  objectiveId: string,
): Promise<ActionResult<null>> {
  if (!validId(id) || !validId(objectiveId)) return invalid("Objectif invalide.");
  const result = await runAction("agents", "Impossible de supprimer cet objectif.", () =>
    api.deleteObjective(id, objectiveId),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function grantToolAction(
  id: string,
  grant: AgentToolGrant,
): Promise<ActionResult<AgentTool>> {
  if (!validId(id) || !agentToolGrantSchema.safeParse(grant).success)
    return invalid("Outil invalide.");
  const result = await runAction("agents", "Impossible d'autoriser cet outil.", () =>
    api.grantTool(id, grant),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function revokeToolAction(
  id: string,
  permissionId: string,
): Promise<ActionResult<null>> {
  if (!validId(id) || !validId(permissionId)) return invalid("Outil invalide.");
  const result = await runAction("agents", "Impossible de révoquer cet outil.", () =>
    api.revokeTool(id, permissionId),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function addMemoryAction(
  id: string,
  input: MemoryCreate,
): Promise<ActionResult<MemoryEntry>> {
  if (!validId(id)) return invalid("Agent invalide.");
  const parsed = memoryCreateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Entrée invalide.");
  const result = await runAction("agents", "Impossible d'ajouter cette entrée.", () =>
    api.addMemory(id, input),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function removeMemoryAction(
  id: string,
  memoryId: string,
): Promise<ActionResult<null>> {
  if (!validId(id) || !validId(memoryId)) return invalid("Entrée invalide.");
  const result = await runAction("agents", "Impossible de supprimer cette entrée.", () =>
    api.deleteMemory(id, memoryId),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function compactMemoryAction(
  id: string,
  force: boolean,
): Promise<ActionResult<CompactionReport>> {
  if (!validId(id)) return invalid("Agent invalide.");
  const result = await runAction("agents", "Impossible de résumer la mémoire.", () =>
    api.compactMemory(id, force),
  );
  if (result.ok) refresh(id);
  return result;
}

/** Action rapide de la liste : pause, reprise, activation d'un brouillon. */
export async function setAgentStatusAction(
  id: string,
  status: "active" | "paused",
): Promise<ActionResult<Agent>> {
  return updateAgentAction(id, { status });
}
