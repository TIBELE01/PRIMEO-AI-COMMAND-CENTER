import { buildApp } from "../app";
import { parseApiEnv } from "../config/env";

/** Construit le document OpenAPI de l'API, sans réseau ni secret (environnement fixe). */
export async function generateOpenApiDocument(): Promise<string> {
  const app = await buildApp(
    parseApiEnv({
      NODE_ENV: "test",
      APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "https://projet.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_doc",
    }),
  );
  try {
    await app.ready();
    return `${JSON.stringify(app.swagger(), null, 2)}\n`;
  } finally {
    await app.close();
  }
}
