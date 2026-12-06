import "server-only";

import {
  missionListSchema,
  missionSchema,
  missionSuggestionsSchema,
  type MissionAssignments,
  type MissionComment,
  type MissionCreate,
  type MissionListQuery,
  type MissionStatusChange,
  type MissionSuggestInput,
  type MissionUpdate,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const nothing = z.null();

export const fetchMissions = (query: Partial<MissionListQuery>) =>
  callApi("/missions", {
    schema: missionListSchema,
    query: Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== undefined && value !== ""),
    ) as Record<string, string | number>,
  });
export const fetchMission = (id: string) => callApi(`/missions/${id}`, { schema: missionSchema });
export const createMission = (input: MissionCreate) =>
  callApi("/missions", { schema: missionSchema, method: "POST", body: input });
export const updateMission = (id: string, patch: MissionUpdate) =>
  callApi(`/missions/${id}`, { schema: missionSchema, method: "PATCH", body: patch });
export const setMissionAssignments = (id: string, body: MissionAssignments) =>
  callApi(`/missions/${id}/assignments`, { schema: missionSchema, method: "PUT", body });
export const changeMissionStatus = (id: string, body: MissionStatusChange) =>
  callApi(`/missions/${id}/status`, { schema: missionSchema, method: "POST", body });
export const commentMission = (id: string, body: MissionComment) =>
  callApi(`/missions/${id}/comments`, { schema: missionSchema, method: "POST", body });
export const deleteMission = (id: string) =>
  callApi(`/missions/${id}`, { schema: nothing, method: "DELETE" });
export const suggestMissionAgents = (body: MissionSuggestInput) =>
  callApi("/missions/suggest-agents", {
    schema: missionSuggestionsSchema,
    method: "POST",
    body,
  });
