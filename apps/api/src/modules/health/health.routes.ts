import { healthResponseSchema, SERVICES } from "@primeo/shared";
import type { ApiEnv } from "../../config/env";
import type { ApiModule } from "../../core/module";
import { errorResponses } from "../../core/responses";

/** Route de santé : utilisée par le frontend, la supervision et l'hébergeur. Publique. */
export const registerHealthRoutes: ApiModule<{ env: ApiEnv }> = (app, _context, { env }) => {
  app.get(
    "/health",
    {
      schema: {
        tags: ["Système"],
        summary: "État de l'API",
        description: "Répond 200 tant que l'API fonctionne. Aucune authentification.",
        response: { 200: healthResponseSchema, ...errorResponses() },
      },
    },
    async () => ({
      status: "ok" as const,
      service: SERVICES.api,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    }),
  );
};
