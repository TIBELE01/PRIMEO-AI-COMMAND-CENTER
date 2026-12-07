import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { NotificationPublisher } from "../event-manager/notification-publisher";
import type { ToolServices } from "@primeo/agent-system";
import { callRpc, type TypedSupabaseClient } from "@primeo/integrations/supabase";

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

export interface HttpGetOptions {
  /** Remplaçables pour les tests. */
  fetchImpl?: typeof fetch;
  resolve?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxRedirects?: number;
}

const defaultResolve = async (hostname: string): Promise<string[]> =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * Lecture HTTPS (GET) sécurisée : HTTPS uniquement, pas d'identifiants dans l'URL, adresse résolue
 * publique uniquement, redirections revalidées une à une, délai et taille bornés.
 * Limite connue : la résolution DNS est vérifiée avant la requête (pas épinglée sur la connexion).
 */
export function createHttpGet(options: HttpGetOptions = {}): NonNullable<ToolServices["httpGet"]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolve = options.resolve ?? defaultResolve;
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 10_000;

  const assertSafe = async (raw: string): Promise<URL> => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("URL invalide.");
    }
    if (url.protocol !== "https:") throw new Error("Seul le HTTPS est autorisé.");
    if (url.username || url.password)
      throw new Error("Les identifiants dans l'URL sont interdits.");
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(hostname) ? [hostname] : await resolve(hostname);
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
      throw new Error("Cette adresse n'est pas joignable (réseau interne ou introuvable).");
    }
    return url;
  };

  return async ({ url, maxChars }) => {
    let current = await assertSafe(url);
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await fetchImpl(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: "application/json, text/plain;q=0.9, text/html;q=0.5",
          "User-Agent": "PrimeoCommandCenter/1.0",
        },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error("Redirection sans destination.");
        current = await assertSafe(new URL(location, current).toString());
        continue;
      }
      const text = await response.text();
      return {
        status: response.status,
        contentType: response.headers.get("content-type"),
        body: text.slice(0, maxChars),
        truncated: text.length > maxChars,
      };
    }
    throw new Error("Trop de redirections.");
  };
}

/** Services d'outils propres aux traitements de fond (notification, rapport, API externe). */
export function createBackgroundToolServices(deps: {
  client: TypedSupabaseClient;
  publisher: NotificationPublisher;
  http?: HttpGetOptions;
}): Pick<ToolServices, "sendNotification" | "publishReport" | "httpGet"> {
  const { client, publisher } = deps;
  return {
    async sendNotification(input) {
      const result = await publisher.publish({
        type: input.severity === "info" ? "system" : "alert",
        severity: input.severity,
        title: input.title,
        ...(input.body ? { body: input.body } : {}),
        ...(input.missionId
          ? {
              linkPath: `/missions/${input.missionId}`,
              entityType: "mission",
              entityId: input.missionId,
            }
          : {}),
      });
      return { recipients: result.recipients };
    },
    async publishReport(input) {
      // Passe par la fonction SQL : source « agent », notification des dirigeants, remplacement géré.
      const published = await callRpc<{ id: string }>(client, "report_publish", {
        p_agent_id: input.agentId,
        p_title: input.title,
        p_summary: input.summary,
        p_content: input.content,
        p_type: input.reportType,
        p_mission_id: input.missionId,
        p_source: "agent",
        p_period_start: null,
        p_period_end: null,
        p_schedule_id: null,
        p_job_id: null,
      });
      return { id: published.id };
    },
    httpGet: createHttpGet(deps.http),
  };
}
