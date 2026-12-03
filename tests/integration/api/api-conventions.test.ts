import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { API_TAGS } from "../../../apps/api/src/core/module";
import { generateOpenApiDocument } from "../../../apps/api/src/docs/openapi-document";

const DOC_PATH = resolve(import.meta.dirname, "../../../docs/api/openapi.json");

type Operation = {
  summary?: string;
  tags?: string[];
  security?: unknown[];
  requestBody?: unknown;
  responses?: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
};

const document = JSON.parse(await generateOpenApiDocument()) as {
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
  components: { securitySchemes: Record<string, unknown>; schemas: Record<string, unknown> };
};

const operations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    label: `${method.toUpperCase()} ${path}`,
    operation,
  })),
);

describe("API interne — conventions imposées à chaque module", () => {
  it("la documentation versionnée (docs/api/openapi.json) est à jour", () => {
    const committed = readFileSync(DOC_PATH, "utf8");
    expect(
      JSON.parse(committed),
      "Régénérez la documentation : pnpm --filter @primeo/api openapi",
    ).toEqual(document);
  });

  it("déclare le schéma de sécurité et le modèle d'erreur commun", () => {
    expect(document.openapi).toMatch(/^3\.1/);
    expect(document.components.securitySchemes).toHaveProperty("bearerAuth");
    expect(document.components.schemas).toHaveProperty("ErrorResponse");
  });

  it.each(operations)("$label : résumé, tag connu, erreurs uniformes", ({ operation }) => {
    expect(operation.summary?.length).toBeGreaterThan(5);
    const known = API_TAGS.map((tag) => tag.name) as string[];
    expect(operation.tags?.length).toBeGreaterThan(0);
    for (const tag of operation.tags ?? []) expect(known).toContain(tag);

    const statuses = Object.keys(operation.responses ?? {});
    expect(statuses.some((status) => status.startsWith("2"))).toBe(true);
    for (const status of ["429", "500"]) expect(statuses).toContain(status);
    // Toute réponse d'erreur a la forme ErrorResponse.
    for (const status of statuses.filter((code) => Number(code) >= 400)) {
      const ref = operation.responses?.[status]?.content?.["application/json"]?.schema?.$ref;
      expect(ref, `statut ${status}`).toBe("#/components/schemas/ErrorResponse");
    }
  });

  it.each(operations.filter(({ operation }) => operation.security))(
    "$label (privée) : documente 401 et 403",
    ({ operation }) => {
      expect(Object.keys(operation.responses ?? {})).toEqual(
        expect.arrayContaining(["401", "403"]),
      );
    },
  );

  it.each(operations.filter(({ operation }) => operation.requestBody))(
    "$label : une entrée validée documente 400",
    ({ operation }) => {
      expect(Object.keys(operation.responses ?? {})).toContain("400");
    },
  );
});
