"use server";

import {
  idParamsSchema,
  opencodeConnectorCreateSchema,
  opencodeMessageCreateSchema,
  opencodePermissionDecisionSchema,
  teamRequestDecisionSchema,
  type OpenCodeAgent,
  type OpenCodeConnectorCreated,
  type OpenCodeMessage,
  type OpenCodeOverview,
  type OpenCodePermissionDecision,
  type OpenCodePermissionRequest,
  type OpenCodeThread,
  type OpenCodeThreadDetail,
  type TeamRequest,
  type TeamRequestDecision,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

const invalid = (message: string): ActionResult<never> => ({ ok: false, message });

function firstIssue(error: ZodError): ActionResult<never> {
  const issue = error.issues[0];
  return {
    ok: false,
    message: issue?.message ?? "Informations invalides.",
    ...(issue?.path[0] ? { fieldErrors: { [String(issue.path[0])]: issue.message } } : {}),
  };
}

function isUuid(value: string): boolean {
  return idParamsSchema.safeParse({ id: value }).success;
}

function revalidateTeam(): void {
  revalidatePath("/");
  revalidatePath("/team", "layout");
  revalidatePath("/approvals");
}

export async function refreshTeamOverviewAction(): Promise<ActionResult<OpenCodeOverview>> {
  return runAction("team", "Actualisation de l'équipe IA impossible.", () =>
    api.fetchTeamOverview(),
  );
}

export async function refreshTeamBoardAction(): Promise<
  ActionResult<{
    overview: OpenCodeOverview;
    agents: OpenCodeAgent[];
    threads: OpenCodeThread[];
  }>
> {
  return runAction("team", "Actualisation de l'équipe IA impossible.", async () => {
    const [overview, agents, threads] = await Promise.all([
      api.fetchTeamOverview(),
      api.fetchTeamAgents(),
      api.fetchTeamThreads(),
    ]);
    return { overview, agents: agents.items, threads: threads.items };
  });
}

/** Instantané complet de la messagerie : vue d'ensemble, agents, fils, permissions et validations réels. */
export async function refreshTeamWorkspaceAction(): Promise<
  ActionResult<{
    overview: OpenCodeOverview;
    agents: OpenCodeAgent[];
    threads: OpenCodeThread[];
    permissions: OpenCodePermissionRequest[];
    requests: TeamRequest[];
  }>
> {
  return runAction("team", "Actualisation de la messagerie impossible.", async () => {
    const [overview, agents, threads, permissions, requests] = await Promise.all([
      api.fetchTeamOverview(),
      api.fetchTeamAgents(),
      api.fetchTeamThreads(),
      api.fetchTeamPermissions(),
      api.fetchTeamRequests(),
    ]);
    return {
      overview,
      agents: agents.items,
      threads: threads.items,
      permissions: permissions.items,
      requests: requests.items,
    };
  });
}

export async function refreshTeamThreadAction(
  threadId: string,
): Promise<ActionResult<OpenCodeThreadDetail>> {
  if (!isUuid(threadId)) return invalid("Conversation invalide.");
  return runAction("team", "Actualisation de la conversation impossible.", () =>
    api.fetchTeamThread(threadId),
  );
}

export async function startTeamThreadAction(
  agentId: string,
): Promise<ActionResult<OpenCodeThreadDetail>> {
  if (!isUuid(agentId)) return invalid("Agent invalide.");
  return runAction("team", "Impossible d'ouvrir la conversation.", async () => {
    const created = await api.openTeamThread(agentId);
    const result = await api.fetchTeamThread(created.thread.id);
    revalidateTeam();
    return result;
  });
}

export async function sendTeamMessageAction(
  threadId: string,
  content: string,
): Promise<ActionResult<{ thread: OpenCodeThread; message: OpenCodeMessage }>> {
  if (!isUuid(threadId)) return invalid("Conversation invalide.");
  const parsed = opencodeMessageCreateSchema.safeParse({ content });
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("team", "Impossible d'envoyer le message.", () =>
    api.sendTeamMessage(threadId, parsed.data.content),
  );
  if (result.ok) revalidateTeam();
  return result;
}

export async function interruptTeamThreadAction(
  threadId: string,
): Promise<ActionResult<{ ok: true }>> {
  if (!isUuid(threadId)) return invalid("Conversation invalide.");
  const result = await runAction("team", "Impossible d'interrompre l'agent.", () =>
    api.interruptTeamThread(threadId),
  );
  if (result.ok) revalidateTeam();
  return result;
}

export async function refreshTeamPermissionsAction(): Promise<
  ActionResult<{ items: OpenCodePermissionRequest[] }>
> {
  return runAction("team", "Actualisation des permissions impossible.", () =>
    api.fetchTeamPermissions(),
  );
}

export async function decideTeamPermissionAction(
  id: string,
  input: { decision: "once" | "reject"; message?: string | undefined },
): Promise<ActionResult<{ ok: true }>> {
  if (!isUuid(id)) return invalid("Demande de permission invalide.");
  const parsed = opencodePermissionDecisionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction(
    "team",
    "Impossible d'enregistrer la décision de permission.",
    () => api.decideTeamPermission(id, parsed.data as OpenCodePermissionDecision),
  );
  if (result.ok) revalidateTeam();
  return result;
}

export async function refreshTeamRequestsAction(): Promise<ActionResult<{ items: TeamRequest[] }>> {
  return runAction("team", "Actualisation des validations impossible.", () =>
    api.fetchTeamRequests(),
  );
}

export async function decideTeamRequestAction(
  id: string,
  input: { decision: "approved" | "refused"; comment?: string | undefined },
): Promise<ActionResult<{ ok: true; decisionId: string }>> {
  if (typeof id !== "string" || id.trim().length === 0 || id.length > 200) {
    return invalid("Demande de validation invalide.");
  }
  const parsed = teamRequestDecisionSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("team", "Impossible d'enregistrer la décision.", () =>
    api.decideTeamRequest(id, parsed.data as TeamRequestDecision),
  );
  if (result.ok) revalidateTeam();
  return result;
}

export async function syncTeamNowAction(): Promise<ActionResult<{ ok: true }>> {
  const result = await runAction("team", "Impossible de demander une synchronisation.", () =>
    api.syncTeamNow(),
  );
  if (result.ok) revalidateTeam();
  return result;
}

export async function createTeamConnectorAction(
  name: string,
): Promise<ActionResult<OpenCodeConnectorCreated>> {
  const parsed = opencodeConnectorCreateSchema.safeParse({ name });
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("team", "Impossible de créer le jeton du connecteur.", () =>
    api.createTeamConnector(parsed.data),
  );
  if (result.ok) revalidateTeam();
  return result;
}
