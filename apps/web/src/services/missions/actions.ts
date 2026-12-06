"use server";

import {
  idParamsSchema,
  missionAssignmentsSchema,
  missionCommentSchema,
  missionCreateSchema,
  missionStatusChangeSchema,
  missionSuggestInputSchema,
  missionUpdateSchema,
  type Mission,
  type MissionAssignments,
  type MissionComment,
  type MissionCreate,
  type MissionStatusChange,
  type MissionSuggestInput,
  type MissionSuggestions,
  type MissionUpdate,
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

function refresh(id?: string) {
  revalidatePath("/missions");
  if (id) revalidatePath(`/missions/${id}`);
}

export async function createMissionAction(input: MissionCreate): Promise<ActionResult<Mission>> {
  const parsed = missionCreateSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible de créer cette mission.", () =>
    api.createMission(parsed.data),
  );
  if (result.ok) refresh();
  return result;
}

export async function updateMissionAction(
  id: string,
  patch: MissionUpdate,
): Promise<ActionResult<Mission>> {
  if (!validId(id)) return invalid("Mission invalide.");
  const parsed = missionUpdateSchema.safeParse(patch);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible d'enregistrer les modifications.", () =>
    api.updateMission(id, parsed.data),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function setMissionAssignmentsAction(
  id: string,
  body: MissionAssignments,
): Promise<ActionResult<Mission>> {
  if (!validId(id)) return invalid("Mission invalide.");
  const parsed = missionAssignmentsSchema.safeParse(body);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction(
    "missions",
    "Impossible de modifier les directeurs assignés.",
    () => api.setMissionAssignments(id, parsed.data),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function changeMissionStatusAction(
  id: string,
  body: MissionStatusChange,
): Promise<ActionResult<Mission>> {
  if (!validId(id)) return invalid("Mission invalide.");
  const parsed = missionStatusChangeSchema.safeParse(body);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible de changer le statut.", () =>
    api.changeMissionStatus(id, parsed.data),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function commentMissionAction(
  id: string,
  body: MissionComment,
): Promise<ActionResult<Mission>> {
  if (!validId(id)) return invalid("Mission invalide.");
  const parsed = missionCommentSchema.safeParse(body);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("missions", "Impossible d'ajouter le commentaire.", () =>
    api.commentMission(id, parsed.data),
  );
  if (result.ok) refresh(id);
  return result;
}

export async function deleteMissionAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Mission invalide.");
  const result = await runAction("missions", "Impossible de supprimer cette mission.", () =>
    api.deleteMission(id),
  );
  if (result.ok) refresh();
  return result;
}

export async function suggestAgentsAction(
  input: MissionSuggestInput,
): Promise<ActionResult<MissionSuggestions>> {
  const parsed = missionSuggestInputSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction("missions", "Impossible de proposer des directeurs pour le moment.", () =>
    api.suggestMissionAgents(parsed.data),
  );
}
