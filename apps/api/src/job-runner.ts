import { hostname } from "node:os";
import type { FastifyInstance } from "fastify";
import { createAIEngineFromEnvironment } from "@primeo/ai-engine";
import { createBuiltinToolRegistry } from "@primeo/agent-system";
import { createServiceClient } from "@primeo/integrations/supabase";
import { buildIntegrationConfig, createVaultFromEnv } from "./config/integrations";
import { createJobRuntime, type JobRuntime } from "@primeo/orchestration";
import type { ApiEnv } from "./config/env";

/**
 * Moteur de traitement intégré à l'API : exécute la file en arrière-plan avec la clé de service.
 * Désactivé sans `SUPABASE_SECRET_KEY` ou avec `JOB_RUNNER=off` (un service « workers » dédié peut alors le porter).
 * Les requêtes de l'interface ne l'attendent jamais : elles mettent un traitement en file et rendent la main.
 */
export function startEmbeddedJobRunner(app: FastifyInstance, env: ApiEnv): JobRuntime | null {
  if (process.env.JOB_RUNNER === "off") {
    app.log.info("Moteur de traitement intégré désactivé (JOB_RUNNER=off).");
    return null;
  }
  if (!env.SUPABASE_SECRET_KEY) {
    app.log.warn("SUPABASE_SECRET_KEY absente : le moteur de traitement n'est pas démarré.");
    return null;
  }
  const client = createServiceClient({ url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY });
  const runtime = createJobRuntime({
    client,
    integrations: buildIntegrationConfig(env, () => createVaultFromEnv(env, client)),
    engine: createAIEngineFromEnvironment(env),
    registry: createBuiltinToolRegistry(),
    workerId: `api-${hostname()}-${process.pid}`,
    logger: {
      info: (object, message) => app.log.info(object, message),
      warn: (object, message) => app.log.warn(object, message),
      error: (object, message) => app.log.error(object, message),
    },
    onError: (error, context) =>
      app.log.error({ error, ...context }, "Notification non enregistrée."),
  });
  runtime.runner.start();
  app.log.info("Moteur de traitement démarré (file, planificateur, battements).");
  return runtime;
}
