import "server-only";

import {
  agentTaskListSchema,
  deliveryListSchema,
  missionAnalyticsSchema,
  missionIdResultSchema,
  missionScheduleListSchema,
  missionTreeSchema,
  orgChartSchema,
  missionTemplateListSchema,
  missionTemplateSchema,
  missionSchema,
  scheduleRunResultSchema,
  type DeliveryListQuery,
  type MissionAnalyticsQuery,
  type MissionDeliverableReview,
  type MissionDeliverableSubmit,
  type MissionScheduleInput,
  type MissionTemplateFromMission,
  type MissionTemplateInput,
  type MissionThreadCommentCreate,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const nothing = z.null();

export const fetchDeliveries = (query: Partial<DeliveryListQuery>) =>
  callApi("/mission-deliveries", {
    schema: deliveryListSchema,
    query: query as Record<string, string | number>,
  });
export const submitDeliverable = (missionId: string, body: MissionDeliverableSubmit) =>
  callApi(`/missions/${missionId}/deliverables`, {
    schema: missionIdResultSchema,
    method: "POST",
    body,
  });
export const reviewDeliverable = (id: string, body: MissionDeliverableReview) =>
  callApi(`/mission-deliverables/${id}/review`, { schema: nothing, method: "POST", body });
export const executeMission = (missionId: string, note?: string) =>
  callApi(`/missions/${missionId}/execute`, {
    schema: z.object({
      mission: missionSchema,
      dispatch: z.object({ threadId: z.uuid(), messageId: z.uuid() }),
    }),
    method: "POST",
    ...(note ? { body: { note } } : {}),
  });

export const fetchTemplates = () =>
  callApi("/mission-templates", { schema: missionTemplateListSchema });
export const createTemplate = (body: MissionTemplateInput) =>
  callApi("/mission-templates", { schema: missionTemplateSchema, method: "POST", body });
export const updateTemplate = (id: string, body: MissionTemplateInput) =>
  callApi(`/mission-templates/${id}`, { schema: missionTemplateSchema, method: "PUT", body });
export const deleteTemplate = (id: string) =>
  callApi(`/mission-templates/${id}`, { schema: nothing, method: "DELETE" });
export const launchTemplate = (id: string, dueAt: string | null) =>
  callApi(`/mission-templates/${id}/launch`, {
    schema: missionIdResultSchema,
    method: "POST",
    body: { dueAt },
  });
export const templateFromMission = (missionId: string, body: MissionTemplateFromMission) =>
  callApi(`/missions/${missionId}/template`, {
    schema: missionTemplateSchema,
    method: "POST",
    body,
  });

export const fetchSchedules = () =>
  callApi("/mission-schedules", { schema: missionScheduleListSchema });
export const createSchedule = (body: MissionScheduleInput) =>
  callApi("/mission-schedules", { schema: missionIdResultSchema, method: "POST", body });
export const updateSchedule = (id: string, body: MissionScheduleInput) =>
  callApi(`/mission-schedules/${id}`, { schema: missionIdResultSchema, method: "PUT", body });
export const setScheduleEnabled = (id: string, isEnabled: boolean) =>
  callApi(`/mission-schedules/${id}/enabled`, {
    schema: nothing,
    method: "PUT",
    body: { isEnabled },
  });
export const deleteSchedule = (id: string) =>
  callApi(`/mission-schedules/${id}`, { schema: nothing, method: "DELETE" });
export const runDueSchedules = () =>
  callApi("/mission-schedules/run-due", { schema: scheduleRunResultSchema, method: "POST" });

export const postThreadComment = (missionId: string, body: MissionThreadCommentCreate) =>
  callApi(`/missions/${missionId}/thread-comments`, {
    schema: missionIdResultSchema,
    method: "POST",
    body,
  });
export const deleteThreadComment = (id: string) =>
  callApi(`/mission-comments/${id}`, { schema: nothing, method: "DELETE" });

export const fetchAnalytics = (query: Partial<MissionAnalyticsQuery>) =>
  callApi("/mission-analytics", {
    schema: missionAnalyticsSchema,
    query: query as Record<string, string | number>,
  });

// ------------------------------------------------------------------ Hiérarchie
export const fetchOrgChart = () => callApi("/organization/chart", { schema: orgChartSchema });
export const fetchAgentTasks = (agentId: string, limit = 50) =>
  callApi(`/agents/${agentId}/tasks`, { schema: agentTaskListSchema, query: { limit } });
export const fetchMissionTree = (missionId: string) =>
  callApi(`/missions/${missionId}/tree`, { schema: missionTreeSchema });
