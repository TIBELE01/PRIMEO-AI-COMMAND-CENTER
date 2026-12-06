import "server-only";

import {
  agentRuntimeListSchema,
  consistencyReportSchema,
  jobDetailSchema,
  jobListSchema,
  jobPolicyListSchema,
  jobPolicySchema,
  scheduledTaskListSchema,
  toolMatrixSchema,
  type JobListQuery,
  type JobPolicyUpdate,
  type OrchestrationRequest,
  type ScheduledTaskInput,
  type ToolConstraints,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const nothing = z.null();
const idResult = z.object({ id: z.uuid() });

export const fetchJobs = (query: Partial<JobListQuery> = {}) =>
  callApi("/jobs", { schema: jobListSchema, query: query as Record<string, string | number> });
export const fetchJob = (id: string) => callApi(`/jobs/${id}`, { schema: jobDetailSchema });
export const submitRequest = (body: OrchestrationRequest) =>
  callApi("/orchestration/requests", { schema: idResult, method: "POST", body });
export const cancelJob = (id: string) =>
  callApi(`/jobs/${id}/cancel`, { schema: nothing, method: "POST" });
export const retryJob = (id: string) =>
  callApi(`/jobs/${id}/retry`, { schema: nothing, method: "POST" });

export const fetchPolicies = () => callApi("/job-policies", { schema: jobPolicyListSchema });
export const savePolicy = (kind: string, body: JobPolicyUpdate) =>
  callApi(`/job-policies/${kind}`, { schema: jobPolicySchema, method: "PUT", body });

export const fetchTasks = () => callApi("/scheduled-tasks", { schema: scheduledTaskListSchema });
export const saveTask = (id: string | null, body: ScheduledTaskInput) =>
  id
    ? callApi(`/scheduled-tasks/${id}`, { schema: idResult, method: "PUT", body })
    : callApi("/scheduled-tasks", { schema: idResult, method: "POST", body });
export const setTaskEnabled = (id: string, enabled: boolean) =>
  callApi(`/scheduled-tasks/${id}/enabled`, { schema: nothing, method: "POST", body: { enabled } });
export const runTask = (id: string) =>
  callApi(`/scheduled-tasks/${id}/run`, { schema: idResult, method: "POST" });
export const deleteTask = (id: string) =>
  callApi(`/scheduled-tasks/${id}`, { schema: nothing, method: "DELETE" });

export const fetchAgentRuntime = () =>
  callApi("/agent-runtime", { schema: agentRuntimeListSchema });
export const fetchConsistency = () => callApi("/consistency", { schema: consistencyReportSchema });

export const fetchToolMatrix = () => callApi("/tool-matrix", { schema: toolMatrixSchema });
export const setToolAccess = (agentId: string, capability: string, granted: boolean) =>
  callApi(`/tool-matrix/${agentId}/${encodeURIComponent(capability)}/access`, {
    schema: nothing,
    method: "PUT",
    body: { granted },
  });
export const setToolConstraints = (agentId: string, capability: string, body: ToolConstraints) =>
  callApi(`/tool-matrix/${agentId}/${encodeURIComponent(capability)}/constraints`, {
    schema: nothing,
    method: "PUT",
    body,
  });
