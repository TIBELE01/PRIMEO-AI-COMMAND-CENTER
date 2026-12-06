import { fileURLToPath } from "node:url";
import { installProcessHandlers } from "@primeo/integrations/monitoring";
import { loadEnvFile } from "@primeo/shared/node";
import { EnvironmentValidationError } from "@primeo/security/secrets";
import { buildApp } from "./app";
import { parseApiEnv, type ApiEnv } from "./config/env";
import { startEmbeddedJobRunner } from "./job-runner";

loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));

let env: ApiEnv;
try {
  env = parseApiEnv();
} catch (error) {
  if (error instanceof EnvironmentValidationError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const app = await buildApp(env);

// Rien ne plante en silence : exception ou promesse rejetée non gérée → rapport puis arrêt propre.
installProcessHandlers({
  reporter: app.errorReporter,
  logger: { fatal: (object, message) => app.log.fatal(object, message) },
});

let jobRuntime: ReturnType<typeof startEmbeddedJobRunner> = null;

async function shutdown(signal: string): Promise<void> {
  app.log.info(`Signal ${signal} reçu, arrêt de l'API…`);
  await jobRuntime?.runner.stop();
  await app.close();
  process.exit(0);
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
  jobRuntime = startEmbeddedJobRunner(app, env);
} catch (error) {
  app.log.error(error, "Impossible de démarrer l'API");
  process.exit(1);
}
