import Fastify, { type FastifyInstance, type FastifyLoggerOptions } from "fastify";
import type { ApiEnv } from "./config/env";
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
import { registerHealthRoutes } from "./modules/health/health.routes";
import { registerNotificationRoutes } from "./modules/notifications/notifications.routes";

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
}

/**
 * Construit l'application Fastify sans la démarrer.
 * Séparé de `main.ts` pour pouvoir être testé sans ouvrir de port réseau.
 */
export async function buildApp(
  env: ApiEnv,
  overrides: Partial<AppDependencies> = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: loggerOptions(env) });
  app.decorateRequest("currentUser", null);

  const dependencies: AppDependencies = {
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
  const requireAuthenticatedUser = createAuthenticationGuard(dependencies);

  await registerSecurity(app, env);
  registerErrorHandling(app);
  registerHealthRoutes(app, env);
  registerAuthenticationRoutes(app, requireAuthenticatedUser);
  registerNotificationRoutes(app, requireAuthenticatedUser, dependencies.createNotificationReader);

  return app;
}
