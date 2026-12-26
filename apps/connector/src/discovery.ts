import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Vérifie qu'une URL OpenCode pointe bien sur la boucle locale (jamais d'API exposée). */
export function assertLoopbackUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`URL OpenCode invalide : ${rawUrl}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`URL OpenCode invalide (protocole) : ${rawUrl}`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `URL OpenCode refusée (${url.hostname}) : seule la boucle locale (127.0.0.1 / localhost) est autorisée.`,
    );
  }
  return `${url.protocol}//${url.host}`;
}

/** Lit le mot de passe du service OpenCode local dans ~/.config/opencode/service.json. */
export function readOpenCodePassword(homeDir: string = homedir()): string | null {
  try {
    const raw = readFileSync(join(homeDir, ".config", "opencode", "service.json"), "utf8");
    const parsed = JSON.parse(raw) as { password?: unknown };
    return typeof parsed.password === "string" && parsed.password.length > 0
      ? parsed.password
      : null;
  } catch {
    return null;
  }
}

/** Découvre l'URL loopback de l'API OpenCode via « opencode service status ». */
export function discoverOpenCodeUrl(): string | null {
  try {
    const output = execFileSync("opencode", ["service", "status"], {
      encoding: "utf8",
      timeout: 8_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const match = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+/.exec(output);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}
