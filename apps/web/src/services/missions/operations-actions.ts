"use server";

import {
  idParamsSchema,
  type AgentTaskList,
  type MissionTree,
  missionDeliverableReviewSchema,
  missionDeliverableSubmitSchema,
  missionScheduleInputSchema,
  missionTemplateFromMissionSchema,
  missionTemplateInputSchema,
  missionThreadCommentCreateSchema,
  type MissionDeliverableReview,
  type MissionDeliverableSubmit,
  type MissionScheduleInput,
  type MissionTemplate,
  type MissionTemplateFromMission,
  type MissionTemplateInput,
  type MissionThreadCommentCreate,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { runAction, type ActionResult } from "@/services/api/action-result";
import { ApiError } from "@/services/api/client";
import * as api from "./operations-api";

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

function refresh(...paths: string[]) {
  revalidatePath("/missions");
  for (const path of paths) revalidatePath(path);
}

// ------------------------------------------------------------------ Exécution IA réelle
export async function executeMissionAction(
  missionId: string,
): Promise<ActionResult<{ threadId: string; messageId: string }>> {
  if (!validId(missionId)) return invalid("Mission invalide.");
  try {
    const { dispatch } = await api.executeMission(missionId);
    refresh(`/missions/${missionId}`, "/missions/validation");
    return { ok: true, data: dispatch };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, message: error.message };
    console.error("[missions] échec du dispatch IA", error);
    return { ok: false, message: "Impossible de lancer l'exécution IA de cette mission." };
  }
}

// ------------------------------------------------------------------ Livrables
export async function submitDeliverableAction(
  missionId: string,
  input: MissionDeliverableSubmit,
): Promise<ActionResult<{ id: string }>> {
  if (!validId(missionId)) return invalid("Mission invalide.");
  const parsed = missionDeliverableSubmitSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible de remettre ce livrable.", () =>
    api.submitDeliverable(missionId, parsed.data),
  );
  if (result.ok) refresh(`/missions/${missionId}`, "/missions/validation");
  return result;
}

export async function reviewDeliverableAction(
  id: string,
  missionId: string,
  input: MissionDeliverableReview,
): Promise<ActionResult<null>> {
  if (!validId(id) || !validId(missionId)) return invalid("Livrable invalide.");
  const parsed = missionDeliverableReviewSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible d'enregistrer votre décision.", () =>
    api.reviewDeliverable(id, parsed.data),
  );
  if (result.ok) refresh(`/missions/${missionId}`, "/missions/validation");
  return result;
}

// ------------------------------------------------------------------ Modèles
export async function createTemplateAction(
  input: MissionTemplateInput,
): Promise<ActionResult<MissionTemplate>> {
  const parsed = missionTemplateInputSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible de créer ce modèle.", () =>
    api.createTemplate(parsed.data),
  );
  if (result.ok) refresh("/missions/templates");
  return result;
}

export async function updateTemplateAction(
  id: string,
  input: MissionTemplateInput,
): Promise<ActionResult<MissionTemplate>> {
  if (!validId(id)) return invalid("Modèle invalide.");
  const parsed = missionTemplateInputSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible d'enregistrer ce modèle.", () =>
    api.updateTemplate(id, parsed.data),
  );
  if (result.ok) refresh("/missions/templates");
  return result;
}

export async function deleteTemplateAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Modèle invalide.");
  const result = await runAction("missions", "Impossible de supprimer ce modèle.", () =>
    api.deleteTemplate(id),
  );
  if (result.ok) refresh("/missions/templates", "/missions/recurring");
  return result;
}

export async function launchTemplateAction(
  id: string,
  dueAt: string | null,
): Promise<ActionResult<{ id: string }>> {
  if (!validId(id)) return invalid("Modèle invalide.");
  const result = await runAction("missions", "Impossible de lancer la mission.", () =>
    api.launchTemplate(id, dueAt),
  );
  if (result.ok) refresh();
  return result;
}

export async function templateFromMissionAction(
  missionId: string,
  input: MissionTemplateFromMission,
): Promise<ActionResult<MissionTemplate>> {
  if (!validId(missionId)) return invalid("Mission invalide.");
  const parsed = missionTemplateFromMissionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible d'enregistrer le modèle.", () =>
    api.templateFromMission(missionId, parsed.data),
  );
  if (result.ok) refresh("/missions/templates");
  return result;
}

// ------------------------------------------------------------------ Récurrence
export async function saveScheduleAction(
  id: string | null,
  input: MissionScheduleInput,
): Promise<ActionResult<{ id: string }>> {
  if (id !== null && !validId(id)) return invalid("Récurrence invalide.");
  const parsed = missionScheduleInputSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible d'enregistrer cette récurrence.", () =>
    id ? api.updateSchedule(id, parsed.data) : api.createSchedule(parsed.data),
  );
  if (result.ok) refresh("/missions/recurring");
  return result;
}

export async function setScheduleEnabledAction(
  id: string,
  isEnabled: boolean,
): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Récurrence invalide.");
  const result = await runAction("missions", "Impossible de modifier cette récurrence.", () =>
    api.setScheduleEnabled(id, isEnabled),
  );
  if (result.ok) refresh("/missions/recurring");
  return result;
}

export async function deleteScheduleAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Récurrence invalide.");
  const result = await runAction("missions", "Impossible de supprimer cette récurrence.", () =>
    api.deleteSchedule(id),
  );
  if (result.ok) refresh("/missions/recurring");
  return result;
}

export async function runDueSchedulesAction(): Promise<ActionResult<{ created: number }>> {
  const result = await runAction("missions", "Impossible de créer les occurrences.", () =>
    api.runDueSchedules(),
  );
  if (result.ok) refresh("/missions/recurring");
  return result;
}

// ------------------------------------------------------------------ Fils de discussion
export async function postThreadCommentAction(
  missionId: string,
  input: MissionThreadCommentCreate,
): Promise<ActionResult<{ id: string }>> {
  if (!validId(missionId)) return invalid("Mission invalide.");
  const parsed = missionThreadCommentCreateSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible de publier ce message.", () =>
    api.postThreadComment(missionId, parsed.data),
  );
  if (result.ok) refresh(`/missions/${missionId}`);
  return result;
}

export async function deleteThreadCommentAction(
  id: string,
  missionId: string,
): Promise<ActionResult<null>> {
  if (!validId(id) || !validId(missionId)) return invalid("Commentaire invalide.");
  const result = await runAction("missions", "Impossible de supprimer ce message.", () =>
    api.deleteThreadComment(id),
  );
  if (result.ok) refresh(`/missions/${missionId}`);
  return result;
}

// Variantes à « mission d'abord », pour les lier (`bind`) depuis la page d'une mission : une fonction
// anonyme ne peut pas être transmise à un composant client, seule une action serveur le peut.
export async function reviewMissionDeliverableAction(
  missionId: string,
  deliverableId: string,
  input: MissionDeliverableReview,
): Promise<ActionResult<null>> {
  return reviewDeliverableAction(deliverableId, missionId, input);
}

export async function deleteMissionThreadCommentAction(
  missionId: string,
  commentId: string,
): Promise<ActionResult<null>> {
  return deleteThreadCommentAction(commentId, missionId);
}

// ------------------------------------------------------------------ Hiérarchie (lecture)
export async function loadAgentTasksAction(agentId: string): Promise<ActionResult<AgentTaskList>> {
  if (!validId(agentId)) return invalid("Agent invalide.");
  return runAction("hierarchy", "Impossible de charger les tâches de cet agent.", () =>
    api.fetchAgentTasks(agentId),
  );
}

export async function loadMissionTreeAction(missionId: string): Promise<ActionResult<MissionTree>> {
  if (!validId(missionId)) return invalid("Mission invalide.");
  return runAction("hierarchy", "Impossible de charger l'arborescence de cette mission.", () =>
    api.fetchMissionTree(missionId),
  );
}
