"use server";

import { settingKeyParamsSchema, type AppSetting } from "@primeo/shared";
import { runAction, type ActionResult } from "@/services/api/action-result";
import { resetSetting, updateSetting } from "./api";

const SAVE_ERROR = "Impossible d'enregistrer ce réglage. Réessayez dans un instant.";

/** La validation de la valeur (type, bornes, plage) est faite par l'API puis par la base. */
export async function saveSettingAction(
  key: string,
  value: unknown,
): Promise<ActionResult<AppSetting>> {
  const parsed = settingKeyParamsSchema.safeParse({ key });
  if (!parsed.success) return { ok: false, message: "Réglage inconnu." };
  return runAction("settings", SAVE_ERROR, () => updateSetting(parsed.data.key, value));
}

export async function resetSettingAction(key: string): Promise<ActionResult<AppSetting>> {
  const parsed = settingKeyParamsSchema.safeParse({ key });
  if (!parsed.success) return { ok: false, message: "Réglage inconnu." };
  return runAction("settings", SAVE_ERROR, () => resetSetting(parsed.data.key));
}
