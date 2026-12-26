import swagger from "@fastify/swagger";
import { APP_NAME } from "@primeo/shared";
import type { FastifyInstance } from "fastify";
import { jsonSchemaTransform, jsonSchemaTransformObject } from "fastify-type-provider-zod";
import { API_TAGS, type ApiModule } from "./module";

/**
 * Documentation OpenAPI 3 GÉNÉRÉE à partir des schémas zod des routes : elle ne peut donc pas
 * diverger du comportement réel (un schéma sert à la fois à valider, typer et documenter).
 * À enregistrer AVANT les routes.
 */
export async function registerOpenApi(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: `${APP_NAME} — API interne`,
        version: "0.1.0",
        description:
          "API interne du centre de commandement. Toutes les routes privées exigent un jeton d'accès Supabase (`Authorization: Bearer …`). Les erreurs ont toutes la forme `ErrorResponse`.",
      },
      servers: [{ url: "http://localhost:4000", description: "Développement local" }],
      tags: API_TAGS.map((tag) => ({ ...tag })),
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
          connectorBearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "prl_…",
            description:
              "Jeton propre au connecteur Primeo Link (haché SHA-256 en base), distinct des sessions du fondateur.",
          },
        },
      },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });
}

/** `GET /openapi.json` : la documentation de l'API, réservée aux personnes connectées. */
export const registerOpenApiRoute: ApiModule = (app, { requireUser }) => {
  app.get("/openapi.json", { onRequest: requireUser, schema: { hide: true } }, async () =>
    app.swagger(),
  );
};
