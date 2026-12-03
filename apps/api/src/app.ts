import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyLoggerOptions } from "fastify";
import type { ApiEnv } from "./config/env";
import { createBackendErrorReporter, type ErrorReporter } from "@primeo/integrations/monitoring";
import {
  createNotificationReader,
  createUserClient,
  type NotificationReader,
} from "@primeo/integrations/supabase";
import { createAuthenticationGuard } from "./guards/authenticate";
import {
  createAccessTokenVerifier,
  type AccessTokenVerifier,
} from "./modules/authentication/access-token";
import { registerAuthenticationRoutes } from "./modules/authentication/authentication.routes";
import {
  createUserProfileLoader,
  type UserProfileLoader,
} from "./modules/authentication/user-profile";
import { registerErrorHandling } from "./middleware/error-handler";
import { registerSecurity } from "./middleware/security";
import { registerClientErrorRoutes } from "./modules/monitoring/client-errors.routes";
import { registerHealthRoutes } from "./modules/health/health.routes";
import { registerNotificationRoutes } from "./modules/notifications/notifications.routes";

declare module "fastify" {
  interface FastifyInstance {
    errorReporter: ErrorReporter;
  }
}

function loggerOptions(env: ApiEnv): FastifyLoggerOptions | false {
  if (env.NODE_ENV === "test") {
    return false;
  }
  // Les en-têtes porteurs de secrets ne sont jamais journalisés.
  const redact = {
    paths: ["req.headers.authorization", "req.headers.cookie"],
    censor: "[secret masqué]",
  };
  if (env.NODE_ENV === "development") {
    return {
      level: env.LOG_LEVEL,
      redact,
      transport: { target: "pino-pretty" },
    } as FastifyLoggerOptions;
  }
  return { level: env.LOG_LEVEL, redact } as FastifyLoggerOptions;
}

/** Dépendances externes remplaçables (notamment dans les tests). */
export interface AppDependencies {
  verifyAccessToken: AccessTokenVerifier;
  loadUserProfile: UserProfileLoader;
  /** Lecteur de notifications agissant au nom de l'utilisateur dont le jeton est fourni. */
  createNotificationReader: (accessToken: string) => NotificationReader;
  /** Rapport centralisé des erreurs (journal, base, notifications). */
  errorReporter: ErrorReporter;
}

/**
 * Construit l'application Fastify sans la démarrer.
 * Séparé de `main.ts` pour pouvoir être testé sans ouvrir de port réseau.
 */
export async function buildApp(
  env: ApiEnv,
  overrides: Partial<AppDependencies> = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(env),
    // Identifiant de requête : repris de l'en-tête s'il est bien formé, sinon généré.
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      return typeof incoming === "string" && /^[\w-]{8,64}$/.test(incoming)
        ? incoming
        : randomUUID();
    },
  });
  app.addHook("onSend", async (request, reply) => {
    void reply.header("x-request-id", request.id);
  });
  app.decorateRequest("currentUser", null);

  const dependencies: Omit<AppDependencies, "errorReporter"> = {
    verifyAccessToken:
      overrides.verifyAccessToken ?? createAccessTokenVerifier({ supabaseUrl: env.SUPABASE_URL }),
    loadUserProfile:
      overrides.loadUserProfile ??
      createUserProfileLoader({
        supabaseUrl: env.SUPABASE_URL,
        publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
      }),
    createNotificationReader:
      overrides.createNotificationReader ??
      ((accessToken) =>
        createNotificationReader(
          createUserClient({
            url: env.SUPABASE_URL,
            publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
            accessToken,
          }),
        )),
  };
  const errorReporter =
    overrides.errorReporter ??
    (() => {
      const { reporter, activeSinks } = createBackendErrorReporter({
        source: "api",
        logger: app.log as never,
        supabase: { url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY },
      });
      if (!activeSinks.includes("supabase")) {
        app.log.warn(
          "SUPABASE_SECRET_KEY absente : les erreurs sont journalisées mais pas stockées en base.",
        );
      }
      return reporter;
    })();
  const requireAuthenticatedUser = createAuthenticationGuard(dependencies);

  app.decorate("errorReporter", errorReporter);
  await registerSecurity(app, env);
  await app.register(rateLimit, { global: false });
  registerErrorHandling(app, errorReporter);
  registerHealthRoutes(app, env);
  registerClientErrorRoutes(app, errorReporter);
  registerAuthenticationRoutes(app, requireAuthenticatedUser);
  registerNotificationRoutes(app, requireAuthenticatedUser, dependencies.createNotificationReader);

  return app;
}
