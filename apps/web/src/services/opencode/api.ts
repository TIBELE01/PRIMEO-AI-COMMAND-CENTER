import "server-only";

import {
  opencodeAgentListSchema,
  opencodeConnectorCreatedSchema,
  opencodeConnectorCreateSchema,
  opencodeMessageCreatedSchema,
  opencodeMessageCreateSchema,
  opencodeOkSchema,
  opencodeOverviewSchema,
  opencodePermissionDecisionSchema,
  opencodePermissionListSchema,
  opencodeThreadCreatedSchema,
  opencodeThreadCreateSchema,
  opencodeThreadDetailSchema,
  opencodeThreadListSchema,
  teamRequestDecisionResultSchema,
  teamRequestDecisionSchema,
  teamRequestListSchema,
  type OpenCodeConnectorCreate,
  type OpenCodePermissionDecision,
  type TeamRequestDecision,
} from "@primeo/shared";
import { callApi } from "@/services/api/client";

export const fetchTeamOverview = () =>
  callApi("/opencode/overview", { schema: opencodeOverviewSchema, timeoutMs: 10_000 });

export const fetchTeamAgents = () =>
  callApi("/opencode/agents", { schema: opencodeAgentListSchema, timeoutMs: 10_000 });

export const fetchTeamThreads = () =>
  callApi("/opencode/threads", { schema: opencodeThreadListSchema, timeoutMs: 10_000 });

export const openTeamThread = (agentId: string) =>
  callApi("/opencode/threads", {
    schema: opencodeThreadCreatedSchema,
    method: "POST",
    body: opencodeThreadCreateSchema.parse({ agentId }),
  });

export const fetchTeamThread = (threadId: string, timeoutMs = 10_000) =>
  callApi(`/opencode/threads/${encodeURIComponent(threadId)}`, {
    schema: opencodeThreadDetailSchema,
    timeoutMs,
  });

/** Envoi texte uniquement : la commande `/prompt` du connecteur ne transmet aucun `files`. */
export const sendTeamMessage = (threadId: string, content: string) =>
  callApi(`/opencode/threads/${encodeURIComponent(threadId)}/messages`, {
    schema: opencodeMessageCreatedSchema,
    method: "POST",
    body: opencodeMessageCreateSchema.parse({ content }),
  });

export const interruptTeamThread = (threadId: string) =>
  callApi(`/opencode/threads/${encodeURIComponent(threadId)}/interrupt`, {
    schema: opencodeOkSchema,
    method: "POST",
  });

export const fetchTeamPermissions = () =>
  callApi("/opencode/permissions", { schema: opencodePermissionListSchema, timeoutMs: 10_000 });

export const decideTeamPermission = (id: string, input: OpenCodePermissionDecision) =>
  callApi(`/opencode/permissions/${encodeURIComponent(id)}/decision`, {
    schema: opencodeOkSchema,
    method: "POST",
    body: opencodePermissionDecisionSchema.parse(input),
  });

export const fetchTeamRequests = () =>
  callApi("/opencode/requests", { schema: teamRequestListSchema, timeoutMs: 10_000 });

export const decideTeamRequest = (id: string, input: TeamRequestDecision) =>
  callApi(`/opencode/requests/${encodeURIComponent(id)}/decision`, {
    schema: teamRequestDecisionResultSchema,
    method: "POST",
    body: teamRequestDecisionSchema.parse(input),
  });

export const syncTeamNow = () =>
  callApi("/opencode/sync", { schema: opencodeOkSchema, method: "POST" });

export const createTeamConnector = (input: OpenCodeConnectorCreate) =>
  callApi("/opencode/connectors", {
    schema: opencodeConnectorCreatedSchema,
    method: "POST",
    body: opencodeConnectorCreateSchema.parse(input),
  });
