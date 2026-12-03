import {
  notificationDraftSchema,
  type NotificationDraft,
  type ValidNotificationDraft,
} from "@primeo/shared";

/** Une notification pour UN destinataire, prête à être enregistrée. */
export interface NotificationRowInput extends ValidNotificationDraft {
  userId: string;
}

/** Port d'écriture (implémenté par @primeo/integrations/supabase) : renvoie le nombre de lignes créées. */
export interface NotificationWriterPort {
  insertMany(rows: NotificationRowInput[]): Promise<number>;
}

/** Port d'annuaire des dirigeants actifs. */
export interface ExecutiveDirectoryPort {
  listExecutiveIds(): Promise<string[]>;
}

/** Destinataires : tous les dirigeants actifs, ou une liste précise d'utilisateurs. */
export type NotificationAudience = "executives" | { userIds: string[] };

export interface PublishResult {
  recipients: number;
  /** Notifications effectivement créées (moins que `recipients` si certaines existaient déjà). */
  created: number;
  /** Vrai si l'enregistrement a échoué et a été confié à `onError`. */
  failed: boolean;
}

/** Notification invalide : erreur de programmation de l'appelant, jamais avalée. */
export class InvalidNotificationError extends Error {
  constructor(details: string) {
    super(`Notification invalide : ${details}`);
    this.name = "InvalidNotificationError";
  }
}

/**
 * Publie des notifications persistantes aux dirigeants (ou à des utilisateurs précis).
 * Point d'entrée unique pour tout événement important : validation, diffusion, dédoublonnage
 * (via `dedupeKey`).
 *
 * Une notification ne doit pas faire échouer l'opération métier qui l'a déclenchée : si
 * `onError` est fourni, une panne d'enregistrement lui est confiée (journal, remontée centrale)
 * et `failed` vaut true. Sans `onError`, l'erreur est relancée : rien ne disparaît en silence.
 */
export class NotificationPublisher {
  constructor(
    private readonly dependencies: {
      writer: NotificationWriterPort;
      directory: ExecutiveDirectoryPort;
      onError?: (error: unknown, context: { title: string }) => void;
    },
  ) {}

  async publish(
    draft: NotificationDraft,
    audience: NotificationAudience = "executives",
  ): Promise<PublishResult> {
    const parsed = notificationDraftSchema.safeParse(draft);
    if (!parsed.success) {
      throw new InvalidNotificationError(
        parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join(" ; "),
      );
    }

    try {
      const recipients = [
        ...new Set(
          audience === "executives"
            ? await this.dependencies.directory.listExecutiveIds()
            : audience.userIds,
        ),
      ];
      if (recipients.length === 0) {
        return { recipients: 0, created: 0, failed: false };
      }
      const created = await this.dependencies.writer.insertMany(
        recipients.map((userId) => ({ ...parsed.data, userId })),
      );
      return { recipients: recipients.length, created, failed: false };
    } catch (error) {
      if (!this.dependencies.onError) {
        throw error;
      }
      this.dependencies.onError(error, { title: parsed.data.title });
      return { recipients: 0, created: 0, failed: true };
    }
  }
}
