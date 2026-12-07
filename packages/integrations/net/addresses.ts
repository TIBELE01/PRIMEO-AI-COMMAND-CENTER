import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Adresse privée, locale ou réservée : jamais jointe par un appel d'agent (protection SSRF). */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    return (
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb")
    );
  }
  return true;
}

/** Résolution DNS (toutes les adresses) ; remplaçable dans les tests. */
export const resolveAddresses = async (hostname: string): Promise<string[]> =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * URL d'un service externe appelé par la plateforme : HTTPS, sans identifiants, adresse publique.
 * Protège contre le SSRF (réseau interne, métadonnées cloud) pour tout connecteur dont l'URL est
 * saisie par un humain (serveur MCP…).
 */
export async function assertPublicHttpsUrl(
  raw: string,
  resolve: (hostname: string) => Promise<string[]> = resolveAddresses,
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("URL invalide.");
  }
  if (url.protocol !== "https:") throw new Error("Seul le HTTPS est autorisé.");
  if (url.username || url.password) throw new Error("Les identifiants dans l'URL sont interdits.");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(hostname) ? [hostname] : await resolve(hostname);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new Error("Cette adresse n'est pas joignable (réseau interne ou introuvable).");
  }
  return url;
}
