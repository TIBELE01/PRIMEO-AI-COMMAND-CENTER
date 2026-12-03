import { fileURLToPath } from "node:url";
import { SERVICES } from "@primeo/shared";
import { loadEnvFile } from "@primeo/shared/node";
import {
  describeEnvironment,
  EnvironmentValidationError,
  loadEnvironment,
  type LoadedEnvironment,
} from "@primeo/security/secrets";
import {
  createBackendErrorReporter,
  installProcessHandlers,
} from "@primeo/integrations/monitoring";
import { pino } from "pino";

loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));

// Validation centralisée de la configuration au démarrage : arrêt immédiat si elle est invalide.
let env: LoadedEnvironment;
try {
  env = loadEnvironment("workers");
} catch (error) {
  if (error instanceof EnvironmentValidationError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const logger = pino({
  name: SERVICES.workers,
  // Les en-têtes et clés ne sont jamais journalisés.
  redact: {
    paths: ["*.authorization", "*.cookie", "*.apiKey", "*.secret"],
    censor: "[secret masqué]",
  },
  level: env.LOG_LEVEL ?? "info",
  ...(env.NODE_ENV === "development" ? { transport: { target: "pino-pretty" } } : {}),
});

const { reporter, activeSinks } = createBackendErrorReporter({
  source: "workers",
  logger,
  supabase: {
    url: env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    secretKey: env.NEXT_PUBLIC_SUPABASE_URL ? env.SUPABASE_SECRET_KEY : undefined,
  },
});
installProcessHandlers({ reporter, logger });
if (!activeSinks.includes("supabase")) {
  logger.warn(
    "SUPABASE_SECRET_KEY absente : les erreurs sont journalisées mais pas stockées en base.",
  );
}

logger.info({ configuration: describeEnvironment(env) }, "Configuration validée.");
// Aucune tâche n'est encore enregistrée : la file de tâches, le planificateur et l'exécution
// des agents seront branchés ici dans les phases suivantes.
logger.info("Workers démarrés — aucune tâche enregistrée pour le moment.");

// Maintient le processus actif jusqu'à un signal d'arrêt (comportement d'un service permanent).
const keepAlive = setInterval(() => undefined, 60_000);

function shutdown(signal: string): void {
  logger.info(`Signal ${signal} reçu, arrêt des workers…`);
  clearInterval(keepAlive);
  logger.flush();
  void reporter.flush().finally(() => process.exit(0));
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
