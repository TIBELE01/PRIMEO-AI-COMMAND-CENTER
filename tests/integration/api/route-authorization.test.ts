import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { generateOpenApiDocument } from "../../../apps/api/src/docs/openapi-document";
import { createTestAuth, TEST_SUPABASE_URL } from "./test-auth";

/** Routes volontairement publiques : tout le reste exige une identité vérifiée CÔTÉ SERVEUR. */
const PUBLIC_ROUTES = new Set([
  "GET /health",
  "GET /health/ready",
  "POST /client-errors",
  "POST /integrations/n8n/callback/{runId}", // public : authentifié par signature HMAC
]);

type Doc = { paths: Record<string, Record<string, { security?: unknown[] }>> };
const document = JSON.parse(await generateOpenApiDocument()) as Doc;
const HTTP = ["get", "post", "put", "patch", "delete"];
const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods)
    .filter(([method]) => HTTP.includes(method))
    .map(([method, operation]) => ({
      key: `${method.toUpperCase()} ${path}`,
      method: method.toUpperCase() as "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      url: path.replace(/\{[^}]+\}/g, "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10"),
      operation,
    })),
);

describe("autorisations : jamais côté client uniquement", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    const auth = await createTestAuth();
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        // Aucun jeton connecteur valide dans ce test : les routes Primeo Link répondent 401.
        opencodeStore: { authenticateConnector: async () => null } as never,
        abuseLimits: {
          generalPerMinute: 1e9,
          sensitivePerMinute: 1e9,
          userSensitivePerMinute: 1e9,
          authFailuresPer5Min: 1e9,
        },
      } as never,
    );
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it("l'API expose des routes à contrôler", () => {
    expect(operations.length).toBeGreaterThan(100);
  });

  it.each(operations)("$key : exige un jeton valide", async ({ key, method, url, operation }) => {
    const response = await app.inject({
      method,
      url,
      ...(method === "GET" || method === "DELETE" ? {} : { payload: {} }),
    });
    if (PUBLIC_ROUTES.has(key)) {
      expect(operation.security ?? [], `${key} est public : à documenter`).toBeDefined();
      return;
    }
    expect(response.statusCode, `${key} doit refuser une requête anonyme`).toBe(401);
    // Un jeton falsifié est refusé de la même façon.
    const forged = await app.inject({
      method,
      url,
      headers: { authorization: "Bearer a.b.c" },
      ...(method === "GET" || method === "DELETE" ? {} : { payload: {} }),
    });
    expect(forged.statusCode).toBe(401);
  });
});
