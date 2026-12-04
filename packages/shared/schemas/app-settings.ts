import { z } from "zod";

export const SETTING_CATEGORIES = ["feature_flag", "preference", "threshold", "schedule"] as const;
export const settingCategorySchema = z.enum(SETTING_CATEGORIES);
export const SETTING_CATEGORY_LABELS: Record<(typeof SETTING_CATEGORIES)[number], string> = {
  feature_flag: "Fonctionnalités",
  preference: "Préférences globales",
  threshold: "Seuils d'alerte",
  schedule: "Plages horaires d'exécution",
};

export const timeWindowSchema = z.object({
  start: z.string(),
  end: z.string(),
  days: z.array(z.number().int().min(1).max(7)),
  timeZone: z.string(),
});
export type TimeWindow = z.infer<typeof timeWindowSchema>;

const jsonValueSchema = z.union([
  z.boolean(),
  z.number(),
  z.string(),
  z.record(z.string(), z.unknown()),
]);

export const appSettingSchema = z
  .object({
    key: z.string(),
    category: settingCategorySchema,
    label: z.string(),
    description: z.string(),
    valueType: z.enum(["boolean", "number", "text", "time_window"]),
    value: jsonValueSchema,
    defaultValue: jsonValueSchema,
    constraints: z.record(z.string(), z.unknown()),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: "AppSetting" });
export type AppSetting = z.infer<typeof appSettingSchema>;
export const appSettingListSchema = z.object({ items: z.array(appSettingSchema) });

export const settingKeyParamsSchema = z.object({
  key: z.string().regex(/^[a-z_]+\.[a-z0-9_]+$/, "Clé de réglage invalide."),
});
export const settingValueBodySchema = z.strictObject({ value: jsonValueSchema });

/** Vrai si `date` tombe dans la plage (jours ISO 1–7, heures locales du fuseau de la plage). */
export function isWithinTimeWindow(window: TimeWindow, date: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: window.timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  if (!window.days.includes(day)) return false;
  const now = `${get("hour")}:${get("minute")}`;
  return window.start <= window.end
    ? now >= window.start && now < window.end
    : now >= window.start || now < window.end;
}
