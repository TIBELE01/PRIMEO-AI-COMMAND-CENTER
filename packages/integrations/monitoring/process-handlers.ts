import type { ErrorReporter } from "./error-reporter";

export interface ProcessHandlerOptions {
  reporter: ErrorReporter;
  logger: { fatal: (object: Record<string, unknown>, message: string) => void };
  /** Remplaçable pour les tests. */
  exit?: (code: number) => void;
  target?: Pick<NodeJS.Process, "on" | "off">;
  flushTimeoutMs?: number;
}

/**
 * Capture les exceptions et promesses rejetées non gérées : elles sont rapportées (journal, base,
 * notification) puis le processus s'arrête avec le code 1. Continuer après une exception non
 * interceptée laisserait le processus dans un état indéterminé ; le superviseur (Render, systemd…)
 * le redémarre proprement.
 */
export function installProcessHandlers(options: ProcessHandlerOptions): () => void {
  const target = options.target ?? process;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let stopping = false;

  const crash = (error: unknown, kind: string): void => {
    if (stopping) {
      exit(1);
      return;
    }
    stopping = true;
    try {
      options.logger.fatal({ kind }, "Erreur non gérée : arrêt du processus.");
      options.reporter.report(error, { severity: "fatal", context: { kind } });
    } finally {
      void options.reporter.flush(options.flushTimeoutMs ?? 3000).finally(() => exit(1));
    }
  };

  const onException = (error: unknown): void => crash(error, "uncaughtException");
  const onRejection = (reason: unknown): void => crash(reason, "unhandledRejection");
  target.on("uncaughtException", onException);
  target.on("unhandledRejection", onRejection);
  return () => {
    target.off("uncaughtException", onException);
    target.off("unhandledRejection", onRejection);
  };
}
