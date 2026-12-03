import { z } from "zod";
import { NOTIFICATION_TYPES } from "./notifications";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Record<Theme, string> = {
  system: "Suivre l'appareil",
  light: "Clair",
  dark: "Sombre",
};

export const DEFAULT_TIME_ZONE = "Europe/Paris";

/** Vrai si le nom est un fuseau horaire IANA reconnu (ex. « Africa/Dakar »). */
export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const timeZoneSchema = z
  .string()
  .max(60)
  .refine(isValidTimeZone, { error: "Fuseau horaire inconnu." });

type ToastKeys = Record<(typeof NOTIFICATION_TYPES)[number], z.ZodBoolean>;

/**
 * Préférences de la personne. Chaque champ a une valeur par défaut : une ligne vide (`{}`) donne
 * des préférences complètes et valides.
 *  - `theme` : apparence de l'interface ;
 *  - `timeZone` : fuseau d'affichage des dates ;
 *  - `notifications.toasts` : quels types de notification affichent une bulle à l'écran.
 *    Les notifications restent TOUJOURS enregistrées dans le centre, et une alerte critique
 *    s'affiche toujours : ces réglages ne peuvent pas faire manquer une information importante.
 */
export const preferencesSchema = z
  .object({
    theme: z.enum(THEMES).default("system"),
    timeZone: timeZoneSchema.default(DEFAULT_TIME_ZONE),
    notifications: z
      .object({
        toasts: z
          .object(
            Object.fromEntries(
              NOTIFICATION_TYPES.map((type) => [type, z.boolean().default(true)]),
            ) as unknown as { [K in keyof ToastKeys]: z.ZodDefault<z.ZodBoolean> },
          )
          .prefault({}),
      })
      .prefault({}),
  })
  .meta({ id: "Preferences" });

export type Preferences = z.infer<typeof preferencesSchema>;

/** Lit des préférences stockées ; toute valeur illisible retombe sur les valeurs par défaut. */
export function parsePreferences(raw: unknown): Preferences {
  const parsed = preferencesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : preferencesSchema.parse({});
}

/** Modification partielle : seuls les champs fournis changent. */
export const preferencesPatchSchema = z
  .strictObject({
    theme: z.enum(THEMES).optional(),
    timeZone: timeZoneSchema.optional(),
    notifications: z
      .strictObject({
        toasts: z
          .strictObject(
            Object.fromEntries(
              NOTIFICATION_TYPES.map((type) => [type, z.boolean().optional()]),
            ) as {
              [K in keyof ToastKeys]: z.ZodOptional<z.ZodBoolean>;
            },
          )
          .optional(),
      })
      .optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, { error: "Aucune modification fournie." })
  .meta({ id: "PreferencesPatch" });

export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;

export function mergePreferences(current: Preferences, patch: PreferencesPatch): Preferences {
  return {
    theme: patch.theme ?? current.theme,
    timeZone: patch.timeZone ?? current.timeZone,
    notifications: {
      toasts: {
        ...current.notifications.toasts,
        ...stripUndefined(patch.notifications?.toasts),
      } as Preferences["notifications"]["toasts"],
    },
  };
}

function stripUndefined<T extends object>(value: T | undefined): Partial<T> {
  return Object.fromEntries(
    Object.entries(value ?? {}).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}

// -----------------------------------------------------------------------------
// Informations personnelles
// -----------------------------------------------------------------------------

export const USER_ROLES = ["executive", "administrator", "observer"] as const;

export const profileSchema = z
  .object({
    id: z.uuid(),
    email: z.email(),
    fullName: z.string(),
    phone: z.string().nullable(),
    jobTitle: z.string().nullable(),
    role: z.enum(USER_ROLES),
    preferences: preferencesSchema,
  })
  .meta({ id: "Profile" });

export type Profile = z.infer<typeof profileSchema>;

export const PHONE_PATTERN = /^[+0-9 ()\-.]+$/;

/** Modification des informations personnelles. L'e-mail, le rôle et l'état du compte n'en font pas partie. */
export const profileUpdateSchema = z
  .strictObject({
    fullName: z
      .string()
      .trim()
      .min(1, { error: "Le nom est obligatoire." })
      .max(120, { error: "120 caractères au plus." })
      .optional(),
    phone: z
      .string()
      .trim()
      .min(3, { error: "Numéro trop court." })
      .max(30, { error: "30 caractères au plus." })
      .regex(PHONE_PATTERN, { error: "Chiffres, espaces, +, ( ) - . uniquement." })
      .nullable()
      .optional(),
    jobTitle: z
      .string()
      .trim()
      .min(1, { error: "Fonction vide." })
      .max(100, { error: "100 caractères au plus." })
      .nullable()
      .optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, { error: "Aucune modification fournie." })
  .meta({ id: "ProfileUpdate" });

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

// -----------------------------------------------------------------------------
// Sessions actives
// -----------------------------------------------------------------------------

export const sessionSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  lastSeenAt: z.iso.datetime({ offset: true }),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  /** Vrai pour la session qui fait cette requête. */
  current: z.boolean(),
});
export type ActiveSession = z.infer<typeof sessionSchema>;

export const sessionListSchema = z
  .object({ items: z.array(sessionSchema) })
  .meta({ id: "SessionList" });
export type SessionList = z.infer<typeof sessionListSchema>;

export const sessionParamsSchema = z.object({ id: z.uuid() });
export const revokedSessionsSchema = z.object({ revoked: z.number().int().min(0) });
