import "server-only";

import { appSettingListSchema, appSettingSchema } from "@primeo/shared";
import { callApi } from "@/services/api/client";

export const fetchSettings = () => callApi("/settings", { schema: appSettingListSchema });

export const updateSetting = (key: string, value: unknown) =>
  callApi(`/settings/${key}`, { schema: appSettingSchema, method: "PUT", body: { value } });

export const resetSetting = (key: string) =>
  callApi(`/settings/${key}/reset`, { schema: appSettingSchema, method: "POST" });
