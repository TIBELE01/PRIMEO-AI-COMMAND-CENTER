import { z } from "zod";

/** Valeurs identiques aux types énumérés de la base (un test le vérifie). */
export const NOTIFICATION_TYPES = [
  "approval_required",
  "alert",
  "report_published",
  "mission_update",
  "system",
] as const;
export const NOTIFICATION_SEVERITIES = ["info", "warning", "critical"] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number];

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  approval_required: "Validation requise",
  alert: "Alerte",
  report_published: "Rapport publié",
  mission_update: "Mission",
  system: "Système",
};

/** Chemin interne uniquement (même règle que la base) : « /missions » oui, « //site.tld » non. */
const internalPath = z
  .string()
  .max(512)
  .regex(/^\/$|^\/[^/\\]/, { error: "doit être un chemin interne (ex. /missions)." });

/** Notification telle que renvoyée par l'API. */
export const notificationSchema = z.object({
  id: z.uuid(),
  type: z.enum(NOTIFICATION_TYPES),
  severity: z.enum(NOTIFICATION_SEVERITIES),
  title: z.string(),
  body: z.string().nullable(),
  linkPath: z.string().nullable(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Notification = z.infer<typeof notificationSchema>;

export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  /** Curseur opaque à renvoyer pour obtenir la page suivante ; null s'il n'y en a plus. */
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationList = z.infer<typeof notificationListSchema>;

export const unreadCountSchema = z.object({ unreadCount: z.number().int().nonnegative() });

export const MAX_NOTIFICATION_PAGE_SIZE = 50;

export const listNotificationsQuerySchema = z.object({
  filter: z.enum(["all", "unread"]).default("all"),
  limit: z.coerce
    .number()
    .int()
    .min(1, { error: "doit être au moins 1." })
    .max(MAX_NOTIFICATION_PAGE_SIZE, {
      error: `ne peut pas dépasser ${MAX_NOTIFICATION_PAGE_SIZE}.`,
    })
    .default(20),
  cursor: z.string().min(1).max(300).optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

/** Marquage lu / non lu : soit une liste d'identifiants, soit « toutes ». */
export const markNotificationsSchema = z
  .object({
    ids: z.array(z.uuid()).min(1).max(100).optional(),
    all: z.literal(true).optional(),
  })
  .refine((value) => (value.ids !== undefined) !== (value.all !== undefined), {
    error: "Indiquez soit `ids`, soit `all`.",
  });
export type MarkNotificationsInput = z.infer<typeof markNotificationsSchema>;

/** Résultat d'un marquage. */
export const markNotificationsResultSchema = z.object({
  updated: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
});

/** Notification à créer (côté backend). */
export const notificationDraftSchema = z.object({
  type: z.enum(NOTIFICATION_TYPES),
  severity: z.enum(NOTIFICATION_SEVERITIES).default("info"),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().max(2000).optional(),
  linkPath: internalPath.optional(),
  entityType: z.string().max(100).optional(),
  entityId: z.uuid().optional(),
  /** Une même clé n'est créée qu'une fois par destinataire (alertes récurrentes). */
  dedupeKey: z.string().min(1).max(200).optional(),
});
export type NotificationDraft = z.input<typeof notificationDraftSchema>;
export type ValidNotificationDraft = z.output<typeof notificationDraftSchema>;

/** Corps de `POST /notifications/mark-unread`. */
export const markNotificationsUnreadSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100),
});
