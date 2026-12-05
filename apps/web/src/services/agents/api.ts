import "server-only";

import {
  activityPageSchema,
  agentTemplateListSchema,
  agentTemplateSchema,
  bootstrapReportSchema,
  conversationMessageListSchema,
  invokeResultSchema,
  promptPreviewSchema,
  toolDescriptorListSchema,
  agentConversationListSchema,
  agentMissionListSchema,
  agentSchema,
  agentSummaryListSchema,
  agentToolListSchema,
  agentToolSchema,
  capabilityListSchema,
  compactionReportSchema,
  departmentListSchema,
  memoryContextSchema,
  memoryEntrySchema,
  memoryListSchema,
  objectiveListSchema,
  objectiveSchema,
  type ActivityQuery,
  type AgentCreateInput,
  type AgentTemplateCreate,
  type InvokeRequest,
  type PromptDraft,
  type AgentToolGrant,
  type AgentUpdate,
  type MemoryCreate,
  type ObjectiveCreate,
  type ObjectiveUpdate,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const nothing = z.null();

export const fetchAgents = () => callApi("/agents", { schema: agentSummaryListSchema });
export const fetchAgent = (id: string) => callApi(`/agents/${id}`, { schema: agentSchema });
export const fetchDepartments = () =>
  callApi("/agents/departments", { schema: departmentListSchema });
export const fetchCapabilities = () =>
  callApi("/agents/capabilities", { schema: capabilityListSchema });

export const createAgent = (input: AgentCreateInput) =>
  callApi("/agents", { schema: agentSchema, method: "POST", body: input, timeoutMs: 15_000 });
export const updateAgent = (id: string, patch: AgentUpdate) =>
  callApi(`/agents/${id}`, { schema: agentSchema, method: "PATCH", body: patch });
export const deleteAgent = (id: string) =>
  callApi(`/agents/${id}`, { schema: nothing, method: "DELETE" });

export const fetchObjectives = (id: string) =>
  callApi(`/agents/${id}/objectives`, { schema: objectiveListSchema });
export const createObjective = (id: string, input: ObjectiveCreate) =>
  callApi(`/agents/${id}/objectives`, { schema: objectiveSchema, method: "POST", body: input });
export const updateObjective = (id: string, objectiveId: string, patch: ObjectiveUpdate) =>
  callApi(`/agents/${id}/objectives/${objectiveId}`, {
    schema: objectiveSchema,
    method: "PATCH",
    body: patch,
  });
export const deleteObjective = (id: string, objectiveId: string) =>
  callApi(`/agents/${id}/objectives/${objectiveId}`, { schema: nothing, method: "DELETE" });

export const fetchTools = (id: string) =>
  callApi(`/agents/${id}/tools`, { schema: agentToolListSchema });
export const grantTool = (id: string, grant: AgentToolGrant) =>
  callApi(`/agents/${id}/tools`, { schema: agentToolSchema, method: "POST", body: grant });
export const revokeTool = (id: string, permissionId: string) =>
  callApi(`/agents/${id}/tools/${permissionId}`, { schema: nothing, method: "DELETE" });

export const fetchMissions = (id: string) =>
  callApi(`/agents/${id}/missions`, { schema: agentMissionListSchema });
export const fetchConversations = (id: string) =>
  callApi(`/agents/${id}/conversations`, { schema: agentConversationListSchema });
export const fetchActivity = (id: string, query: ActivityQuery = {}) =>
  callApi(`/agents/${id}/activity`, {
    schema: activityPageSchema,
    query: { limit: 30, ...query } as Record<string, string | number>,
  });

export const fetchToolRegistry = () =>
  callApi("/agents/tools", { schema: toolDescriptorListSchema });
export const fetchTemplates = () =>
  callApi("/agents/templates", { schema: agentTemplateListSchema });
export const createTemplate = (input: AgentTemplateCreate) =>
  callApi("/agents/templates", { schema: agentTemplateSchema, method: "POST", body: input });
export const deleteTemplate = (id: string) =>
  callApi(`/agents/templates/${id}`, { schema: nothing, method: "DELETE" });
export const previewPrompt = (draft: PromptDraft) =>
  callApi("/agents/prompt-preview", { schema: promptPreviewSchema, method: "POST", body: draft });
export const fetchAgentPrompt = (id: string) =>
  callApi(`/agents/${id}/prompt`, { schema: promptPreviewSchema });
export const invokeAgent = (id: string, input: InvokeRequest) =>
  callApi(`/agents/${id}/invoke`, {
    schema: invokeResultSchema,
    method: "POST",
    body: input,
    timeoutMs: 130_000,
  });
export const fetchMessages = (id: string, conversationId: string) =>
  callApi(`/agents/${id}/conversations/${conversationId}/messages`, {
    schema: conversationMessageListSchema,
  });
export const bootstrapDirectors = () =>
  callApi("/agents/bootstrap", {
    schema: bootstrapReportSchema,
    method: "POST",
    timeoutMs: 60_000,
  });

export const fetchMemory = (id: string, view: "live" | "archived" | "all" = "live") =>
  callApi(`/agents/${id}/memory`, { schema: memoryListSchema, query: { view, limit: 100 } });
export const fetchMemoryContext = (id: string) =>
  callApi(`/agents/${id}/memory/context`, { schema: memoryContextSchema });
export const addMemory = (id: string, input: MemoryCreate) =>
  callApi(`/agents/${id}/memory`, { schema: memoryEntrySchema, method: "POST", body: input });
export const deleteMemory = (id: string, memoryId: string) =>
  callApi(`/agents/${id}/memory/${memoryId}`, { schema: nothing, method: "DELETE" });
export const compactMemory = (id: string, force: boolean) =>
  callApi(`/agents/${id}/memory/compact`, {
    schema: compactionReportSchema,
    method: "POST",
    body: { force },
    timeoutMs: 90_000,
  });
