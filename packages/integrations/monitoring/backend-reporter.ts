import type { ErrorSource } from "@primeo/shared";
import { createServiceClient } from "../supabase/clients";
import { createExecutiveDirectory, createNotificationWriter } from "../supabase/notifications";
import { ErrorReporter, type ErrorSink } from "./error-reporter";
import { createLogSink, createNotificationSink, createSupabaseErrorSink } from "./sinks";

export interface BackendReporterOptions {
  source: ErrorSource;
  logger: {
    error: (object: Record<string, unknown>, message: string) => void;
    fatal?: (object: Record<string, unknown>, message: string) => void;
  };
  /**
   * Accès de service à Supabase. Sans clé secrète, seul le journal structuré est actif :
   * le rapport reste honnête (rien n'est prétendu stocké) et l'absence est consignée au démarrage.
   */
  supabase?: { url: string; secretKey: string | undefined; fetch?: typeof fetch };
}

/**
 * Rapporteur d'erreurs du backend (API, workers) : journal toujours actif ; stockage dans
 * `error_events` et notification des dirigeants (erreurs fatales) si la clé de service est fournie.
 */
export function createBackendErrorReporter(options: BackendReporterOptions): {
  reporter: ErrorReporter;
  activeSinks: string[];
} {
  const sinks: ErrorSink[] = [createLogSink(options.logger)];
  const { supabase } = options;
  if (supabase?.secretKey) {
    const client = createServiceClient({
      url: supabase.url,
      secretKey: supabase.secretKey,
      ...(supabase.fetch ? { fetch: supabase.fetch } : {}),
    });
    const writer = createNotificationWriter(client);
    const directory = createExecutiveDirectory(client);
    sinks.push(
      createSupabaseErrorSink(client),
      createNotificationSink({
        async publish(draft) {
          const recipients = await directory.listExecutiveIds();
          return writer.insertMany(recipients.map((userId) => ({ ...draft, userId })));
        },
      }),
    );
  }
  const reporter = new ErrorReporter({
    source: options.source,
    sinks,
    onSinkFailure: (sink, error) =>
      options.logger.error(
        { sink, reason: error instanceof Error ? error.message : String(error) },
        "Un puits de rapport d'erreurs a échoué.",
      ),
  });
  return { reporter, activeSinks: sinks.map((sink) => sink.name) };
}
