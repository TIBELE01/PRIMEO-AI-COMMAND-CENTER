import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Variables locales (ex. TEST_DATABASE_URL) lues depuis le .env racine s'il existe.
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

// Tests centralisés dans /tests (unitaires, intégration, agents).
// Les tests de bout en bout (Playwright) ont leur propre configuration dans tests/e2e.
// Les tests de composants déclarent `// @vitest-environment jsdom` en tête de fichier.
export default defineConfig({
  // Les composants de apps/web déclarent `jsx: preserve` (Next les compile) : on force ici la
  // transformation automatique de React pour pouvoir les tester depuis /tests.
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./apps/web/src", import.meta.url)),
      "server-only": fileURLToPath(
        new URL("./tests/unit/web/server-only-stub.ts", import.meta.url),
      ),
    },
  },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["tests/{unit,integration,agents}/**/*.test.{ts,tsx}"],
    passWithNoTests: true,
  },
});
