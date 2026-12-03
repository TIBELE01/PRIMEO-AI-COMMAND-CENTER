import "server-only";

import {
  preferencesSchema,
  profileSchema,
  revokedSessionsSchema,
  sessionListSchema,
  type PreferencesPatch,
  type ProfileUpdate,
} from "@primeo/shared";
import { callApi } from "@/services/api/client";

export function fetchProfile() {
  return callApi("/profile", { schema: profileSchema });
}

export function updateProfile(input: ProfileUpdate) {
  return callApi("/profile", { schema: profileSchema, method: "PATCH", body: input });
}

export function updatePreferences(patch: PreferencesPatch) {
  return callApi("/profile/preferences", {
    schema: preferencesSchema,
    method: "PATCH",
    body: patch,
  });
}

export function fetchSessions() {
  return callApi("/sessions", { schema: sessionListSchema });
}

export function revokeSession(id: string) {
  return callApi(`/sessions/${id}`, { schema: revokedSessionsSchema, method: "DELETE" });
}

export function revokeOtherSessions() {
  return callApi("/sessions/revoke-others", { schema: revokedSessionsSchema, method: "POST" });
}
