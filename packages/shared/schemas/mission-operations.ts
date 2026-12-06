import { z } from "zod";
import { missionDeliverableSchema } from "./mission-threads";
import {
  missionAssignmentInputSchema,
  missionPrioritySchema,
  missionStatusSchema,
} from "./missions";

const isoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------
// Espace de validation des livrables
// ---------------------------------------------------------------------------
export const DELIVERY_FILTERS = ["pending", "reviewed", "all"] as const;
export const deliveryFilterSchema = z.enum(DELIVERY_FILTERS);
export type DeliveryFilter = z.infer<typeof deliveryFilterSchema>;
export const DELIVERY_FILTER_LABELS: Record<DeliveryFilter, string> = {
  pending: "À examiner",
  reviewed: "Examinés",
  all: "Tous",
};

export const deliveryListQuerySchema = z.object({
  filter: deliveryFilterSchema.default("pending"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type DeliveryListQuery = z.infer<typeof deliveryListQuerySchema>;

export const deliveryItemSchema = z
  .object({
    deliverable: missionDeliverableSchema,
    mission: z.object({
      id: z.uuid(),
      reference: z.string(),
      title: z.string(),
      status: missionStatusSchema,
      priority: missionPrioritySchema,
      dueAt: isoDateTime.nullable(),
      leadName: z.string().nullable(),
    }),
  })
  .meta({ id: "DeliveryItem" });
export type DeliveryItem = z.infer<typeof deliveryItemSchema>;

export const deliveryListSchema = z
  .object({
    items: z.array(deliveryItemSchema),
    /** Livrables en attente d'examen, quel que soit le filtre. */
    pendingCount: z.number().int().nonnegative(),
  })
  .meta({ id: "DeliveryList" });
export type DeliveryList = z.infer<typeof deliveryListSchema>;

// ---------------------------------------------------------------------------
// Modèles de mission
// ---------------------------------------------------------------------------
export const missionTemplateSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    departmentId: z.uuid().nullable(),
    departmentName: z.string().nullable(),
    title: z.string(),
    missionDescription: z.string().nullable(),
    objective: z.string().nullable(),
    deliverable: z.string().nullable(),
    priority: missionPrioritySchema,
    /** Échéance proposée : nombre de jours après le lancement. */
    dueOffsetDays: z.number().int().nullable(),
    assignments: z.array(
      missionAssignmentInputSchema.extend({
        displayName: z.string().nullable(),
        title: z.string().nullable(),
      }),
    ),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ id: "MissionTemplate" });
export type MissionTemplate = z.infer<typeof missionTemplateSchema>;

export const missionTemplateListSchema = z
  .object({ items: z.array(missionTemplateSchema) })
  .meta({ id: "MissionTemplateList" });
export type MissionTemplateList = z.infer<typeof missionTemplateListSchema>;

const optionalText = (max: number) => z.string().trim().max(max).nullish();

export const missionTemplateInputSchema = z
  .object({
    name: z.string().trim().min(1, "Le nom est obligatoire.").max(200),
    description: optionalText(2000),
    departmentId: z.uuid().nullish(),
    title: z.string().trim().min(1, "Le titre est obligatoire.").max(300),
    missionDescription: optionalText(20000),
    objective: optionalText(2000),
    deliverable: optionalText(2000),
    priority: missionPrioritySchema.default("normal"),
    dueOffsetDays: z.number().int().min(1).max(730).nullish(),
    assignments: z.array(missionAssignmentInputSchema).max(12).default([]),
  })
  .meta({ id: "MissionTemplateWrite" });
export type MissionTemplateInput = z.infer<typeof missionTemplateInputSchema>;

export const missionTemplateFromMissionSchema = z
  .object({
    name: z.string().trim().min(1, "Donnez un nom au modèle.").max(200),
    departmentId: z.uuid().nullish(),
  })
  .meta({ id: "MissionTemplateFromMission" });
export type MissionTemplateFromMission = z.infer<typeof missionTemplateFromMissionSchema>;

export const missionTemplateLaunchSchema = z
  .object({ dueAt: isoDateTime.nullish() })
  .meta({ id: "MissionTemplateLaunch" });
export type MissionTemplateLaunch = z.infer<typeof missionTemplateLaunchSchema>;

export const missionIdResultSchema = z.object({ id: z.uuid() }).meta({ id: "MissionIdResult" });

// ---------------------------------------------------------------------------
// Missions récurrentes
// ---------------------------------------------------------------------------
export const SCHEDULE_FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export const scheduleFrequencySchema = z.enum(SCHEDULE_FREQUENCIES);
export type ScheduleFrequency = z.infer<typeof scheduleFrequencySchema>;
export const SCHEDULE_FREQUENCY_LABELS: Record<ScheduleFrequency, string> = {
  daily: "Tous les jours",
  weekly: "Toutes les semaines",
  monthly: "Tous les mois",
};
/** ISO : 1 = lundi … 7 = dimanche. */
export const WEEKDAY_LABELS = [
  "Lundi",
  "Mardi",
  "Mercredi",
  "Jeudi",
  "Vendredi",
  "Samedi",
  "Dimanche",
] as const;

/** « Tous les lundis à 08:00 », « Le 15 de chaque mois à 09:30 »… */
export function describeSchedule(input: {
  frequency: ScheduleFrequency;
  weekday: number | null;
  monthDay: number | null;
  runTime: string;
}): string {
  const time = input.runTime.slice(0, 5);
  switch (input.frequency) {
    case "daily":
      return `Tous les jours à ${time}`;
    case "weekly": {
      const day = WEEKDAY_LABELS[(input.weekday ?? 1) - 1] ?? "Lundi";
      return `Chaque ${day.toLowerCase()} à ${time}`;
    }
    default:
      return `Le ${input.monthDay ?? 1}${input.monthDay === 1 ? "er" : ""} de chaque mois à ${time}`;
  }
}

export const missionScheduleSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    templateId: z.uuid(),
    templateName: z.string(),
    frequency: scheduleFrequencySchema,
    weekday: z.number().int().min(1).max(7).nullable(),
    monthDay: z.number().int().min(1).max(31).nullable(),
    runTime: z.string(),
    timezone: z.string(),
    isEnabled: z.boolean(),
    nextRunAt: isoDateTime.nullable(),
    lastRunAt: isoDateTime.nullable(),
    occurrences: z.number().int().nonnegative(),
    description: z.string(),
    createdAt: isoDateTime,
  })
  .meta({ id: "MissionSchedule" });
export type MissionSchedule = z.infer<typeof missionScheduleSchema>;

export const missionScheduleListSchema = z
  .object({ items: z.array(missionScheduleSchema) })
  .meta({ id: "MissionScheduleList" });
export type MissionScheduleList = z.infer<typeof missionScheduleListSchema>;

export const missionScheduleInputSchema = z
  .object({
    name: z.string().trim().min(1, "Donnez un nom à la récurrence.").max(200),
    templateId: z.uuid(),
    frequency: scheduleFrequencySchema,
    weekday: z.number().int().min(1).max(7).nullish(),
    monthDay: z.number().int().min(1).max(31).nullish(),
    runTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM.")
      .default("08:00"),
    timezone: z.string().trim().min(1).max(64).default("Europe/Paris"),
  })
  .refine((v) => v.frequency !== "weekly" || v.weekday != null, {
    message: "Choisissez le jour de la semaine.",
    path: ["weekday"],
  })
  .refine((v) => v.frequency !== "monthly" || v.monthDay != null, {
    message: "Choisissez le jour du mois.",
    path: ["monthDay"],
  })
  .meta({ id: "MissionScheduleWrite" });
export type MissionScheduleInput = z.infer<typeof missionScheduleInputSchema>;

export const missionScheduleEnabledSchema = z
  .object({ isEnabled: z.boolean() })
  .meta({ id: "MissionScheduleEnabled" });

export const scheduleRunResultSchema = z
  .object({ created: z.number().int().nonnegative() })
  .meta({ id: "ScheduleRunResult" });

// ---------------------------------------------------------------------------
// Analytique
// ---------------------------------------------------------------------------
export const ANALYTICS_BUCKETS = ["day", "week", "month"] as const;
export const analyticsBucketSchema = z.enum(ANALYTICS_BUCKETS);
export type AnalyticsBucket = z.infer<typeof analyticsBucketSchema>;

export const ANALYTICS_RANGES = ["30", "90", "180", "365"] as const;
export const ANALYTICS_RANGE_LABELS: Record<(typeof ANALYTICS_RANGES)[number], string> = {
  "30": "30 derniers jours",
  "90": "90 derniers jours",
  "180": "6 derniers mois",
  "365": "12 derniers mois",
};

export const missionAnalyticsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(730).default(90),
  bucket: analyticsBucketSchema.default("week"),
});
export type MissionAnalyticsQuery = z.infer<typeof missionAnalyticsQuerySchema>;

const missionRef = z.object({
  id: z.uuid(),
  reference: z.string(),
  title: z.string(),
  status: missionStatusSchema,
  dueAt: isoDateTime.nullable(),
});

export const missionAnalyticsSchema = z
  .object({
    from: isoDateTime,
    to: isoDateTime,
    bucket: analyticsBucketSchema,
    total: z.number().int().nonnegative(),
    byStatus: z.record(z.string(), z.number().int().nonnegative()),
    byPriority: z.record(z.string(), z.number().int().nonnegative()),
    completed: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    late: z.number().int().nonnegative(),
    /** Missions clôturées ayant une échéance (base du taux de respect). */
    dueTracked: z.number().int().nonnegative(),
    onTime: z.number().int().nonnegative(),
    /** Pourcentage de missions clôturées dans les temps ; null sans mission clôturée à échéance. */
    onTimeRate: z.number().min(0).max(100).nullable(),
    /** Durée moyenne de traitement (démarrage → clôture), en heures. */
    avgProcessingHours: z.number().nullable(),
    byDirector: z.array(
      z.object({
        agentId: z.uuid(),
        name: z.string(),
        title: z.string(),
        total: z.number().int().nonnegative(),
        completed: z.number().int().nonnegative(),
        blocked: z.number().int().nonnegative(),
        late: z.number().int().nonnegative(),
        avgProcessingHours: z.number().nullable(),
      }),
    ),
    byPeriod: z.array(
      z.object({
        start: isoDateTime,
        created: z.number().int().nonnegative(),
        completed: z.number().int().nonnegative(),
      }),
    ),
    lateMissions: z.array(missionRef),
    blockedMissions: z.array(missionRef),
  })
  .meta({ id: "MissionAnalytics" });
export type MissionAnalytics = z.infer<typeof missionAnalyticsSchema>;

/** « 3 h », « 2 j 4 h », « — » : durée lisible à partir d'heures. */
export function formatHours(hours: number | null | undefined): string {
  if (hours == null) return "—";
  if (hours < 1) return "moins d'1 h";
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`.replace(".", ",");
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours - days * 24);
  return rest > 0 ? `${days} j ${rest} h` : `${days} j`;
}
