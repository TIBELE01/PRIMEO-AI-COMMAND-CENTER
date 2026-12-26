import { homedir } from "node:os";
import { join } from "node:path";
import { loadEnvironment } from "@primeo/security/secrets";

export interface ConnectorConfig {
  nodeEnv: string;
  logLevel: string;
  apiUrl: string;
  token: string;
  name: string;
  teamDir: string;
  opencodeUrl: string | null;
  opencodePassword: string | null;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Valide la configuration du connecteur (service « connector » du catalogue central).
 * Le jeton est obligatoire au démarrage ; l'URL et le mot de passe OpenCode peuvent être
 * découverts automatiquement sur la machine.
 */
export function loadConnectorConfig(
  source: Record<string, string | undefined> = process.env,
): ConnectorConfig {
  const env = loadEnvironment("connector", source);
  const token = env.PRIMEO_CONNECTOR_TOKEN;
  if (!token) {
    throw new Error(
      "PRIMEO_CONNECTOR_TOKEN manquant : créez le connecteur dans le Command Center puis copiez le jeton fourni.",
    );
  }
  const apiUrl = (env.PRIMEO_API_URL ?? "http://localhost:4000").replace(/\/+$/, "");
  const parsedApi = new URL(apiUrl);
  const isLoopback = LOOPBACK_HOSTS.has(parsedApi.hostname);
  const nodeEnv = env.NODE_ENV ?? "development";
  if (nodeEnv === "production" && parsedApi.protocol !== "https:" && !isLoopback) {
    throw new Error("PRIMEO_API_URL doit utiliser HTTPS en production.");
  }
  const teamDirRaw = env.PRIMEO_TEAM_DIR ?? join(homedir(), "primeo-ai-team");
  const teamDir = teamDirRaw.startsWith("~/") ? join(homedir(), teamDirRaw.slice(2)) : teamDirRaw;
  return {
    nodeEnv,
    logLevel: env.LOG_LEVEL ?? "info",
    apiUrl,
    token,
    name: env.PRIMEO_CONNECTOR_NAME ?? "termux",
    teamDir,
    opencodeUrl: env.OPENCODE_SERVER_URL ?? null,
    opencodePassword: env.OPENCODE_SERVER_PASSWORD ?? null,
  };
}
