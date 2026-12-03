import type { TypedSupabaseClient } from "../supabase/clients";
import type { ErrorSink } from "./error-reporter";

/** Journal structuré (toujours actif) : une ligne JSON par erreur, exploitable par la plateforme d'hébergement. */
export function createLogSink(logger: {
  error: (object: Record<string, unknown>, message: string) => void;
  fatal?: (object: Record<string, unknown>, message: string) => void;
}): ErrorSink {
  return {
    name: "log",
    handle(event) {
      const write = event.severity === "fatal" && logger.fatal ? logger.fatal : logger.error;
      write.call(logger, { error: event }, `Erreur ${event.source} : ${event.message}`);
    },
  };
}

/** Stockage durable dans `error_events` (client de service : écriture réservée au backend). */
export function createSupabaseErrorSink(client: TypedSupabaseClient): ErrorSink {
  return {
    name: "supabase",
    async handle(event) {
      const { error } = await client.from("error_events").insert({
        occurred_at: event.occurredAt,
        source: event.source,
        severity: event.severity,
        fingerprint: event.fingerprint,
        name: event.name,
        message: event.message,
        stack: event.stack ?? null,
        code: event.code ?? null,
        request_id: event.requestId ?? null,
        user_id: event.userId ?? null,
        route: event.route ?? null,
        occurrences: event.occurrences,
        context: event.context as never,
      });
      if (error) {
        throw new Error(`Enregistrement de l'erreur impossible : ${error.message}`);
      }
    },
  };
}

/** Port minimal vers le diffuseur de notifications (évite une dépendance vers l'orchestration). */
export interface ExecutiveNotifier {
  publish(
    draft: {
      type: "alert";
      severity: "critical";
      title: string;
      body: string;
      linkPath: string;
      dedupeKey: string;
    },
    audience: "executives",
  ): Promise<unknown>;
}

/** Prévient les dirigeants des erreurs fatales, au plus une fois par heure et par type d'erreur. */
export function createNotificationSink(notifier: ExecutiveNotifier): ErrorSink {
  return {
    name: "notifications",
    async handle(event) {
      if (event.severity !== "fatal") return;
      const hour = event.occurredAt.slice(0, 13).replace(/\D/g, "");
      await notifier.publish(
        {
          type: "alert",
          severity: "critical",
          title: `Erreur critique (${event.source})`,
          body: event.message.slice(0, 500),
          linkPath: "/activity",
          dedupeKey: `error:${event.fingerprint}:${hour}`,
        },
        "executives",
      );
    },
  };
}
