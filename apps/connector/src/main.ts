import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { pino } from "pino";
import { loadEnvFile } from "@primeo/shared/node";
import { EnvironmentValidationError } from "@primeo/security/secrets";
import { PrimeoApiClient } from "./api-client";
import { loadConnectorConfig } from "./config";
import { assertLoopbackUrl, discoverOpenCodeUrl, readOpenCodePassword } from "./discovery";
import { OpenCodeClient } from "./opencode-client";
import { ConnectorRunner, describeError } from "./runner";

export const CONNECTOR_VERSION = "1.0.0";

loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));

async function main(): Promise<void> {
  let config: ReturnType<typeof loadConnectorConfig>;
  try {
    config = loadConnectorConfig(process.env);
  } catch (error) {
    if (error instanceof EnvironmentValidationError) console.error(error.message);
    else console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const logger = pino({
    name: "primeo-link",
    redact: {
      paths: ["*.authorization", "*.token", "*.password", "*.secret", "token", "password"],
      censor: "[secret masqué]",
    },
    level: config.logLevel,
    ...(config.nodeEnv === "development" ? { transport: { target: "pino-pretty" } } : {}),
  });

  // Adresse OpenCode : variable dédiée ou découverte via « opencode service status ».
  // Seule la boucle locale est acceptée (l'API OpenCode n'est jamais exposée).
  let opencodeUrl: string;
  try {
    const rawUrl = config.opencodeUrl ?? discoverOpenCodeUrl();
    if (!rawUrl) {
      throw new Error(
        "Service OpenCode introuvable : lancez-le ou définissez OPENCODE_SERVER_URL (loopback uniquement).",
      );
    }
    opencodeUrl = assertLoopbackUrl(rawUrl);
  } catch (error) {
    logger.fatal({ error: describeError(error) }, "Adresse OpenCode invalide ou introuvable.");
    process.exit(1);
  }

  const opencodePassword = config.opencodePassword ?? readOpenCodePassword();
  if (!opencodePassword) {
    logger.fatal(
      "Mot de passe OpenCode introuvable : définissez OPENCODE_SERVER_PASSWORD ou vérifiez ~/.config/opencode/service.json.",
    );
    process.exit(1);
  }

  const api = new PrimeoApiClient({ baseUrl: config.apiUrl, token: config.token });
  const opencode = new OpenCodeClient({
    baseUrl: opencodeUrl,
    password: opencodePassword,
    teamDir: config.teamDir,
  });
  const runner = new ConnectorRunner({
    api,
    opencode,
    teamDir: config.teamDir,
    connectorName: config.name,
    version: CONNECTOR_VERSION,
    logger,
    host: hostname(),
  });

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "Arrêt de Primeo Link…");
    void runner.stop().finally(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  logger.info(
    {
      connector: config.name,
      apiUrl: config.apiUrl,
      teamDir: config.teamDir,
      opencodeUrl,
      version: CONNECTOR_VERSION,
    },
    "Primeo Link démarré — battement, commandes et synchronisation actifs.",
  );
  runner.start();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
