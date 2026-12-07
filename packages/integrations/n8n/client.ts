import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Contrat Primeo ⇄ n8n.
 *
 *  Primeo → n8n : POST {baseUrl}/webhook/{chemin}, corps JSON
 *      { runId, workflow, input, callbackUrl, requestedAt }
 *    en-têtes X-Primeo-Timestamp (secondes) et X-Primeo-Signature = « sha256= » + HMAC-SHA256(secret,
 *    `${timestamp}.${corps}`). Le workflow n8n DOIT vérifier la signature (voir workflows/n8n/README.md).
 *
 *  n8n → Primeo : soit réponse immédiate (nœud « Respond to Webhook ») { status: "succeeded"|"failed", output },
 *    soit accusé de réception (202, ou 200 sans statut final) puis rappel signé de la même façon sur callbackUrl.
 */
export const SIGNATURE_HEADER = "x-primeo-signature";
export const TIMESTAMP_HEADER = "x-primeo-timestamp";
const SIGNATURE_PREFIX = "sha256=";
const TOLERANCE_SECONDS = 300;

export function signPayload(secret: string, timestamp: number, body: string): string {
  return `${SIGNATURE_PREFIX}${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** Signature valide ET récente (anti-rejeu : 5 minutes). Comparaison en temps constant. */
export function verifySignature(input: {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  body: string;
  nowSeconds?: number;
}): boolean {
  const { secret, timestamp, signature, body } = input;
  if (!timestamp || !signature || !/^\d{9,12}$/.test(timestamp)) return false;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signPayload(secret, Number(timestamp), body));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export class N8nError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "N8nError";
  }
}

export interface N8nConfig {
  baseUrl: string;
  signingSecret: string;
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch;
}

export type N8nTriggerResult =
  | { kind: "final"; status: "succeeded" | "failed"; output: unknown; error: string | null }
  | { kind: "accepted" };

const PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_/-]{0,119}$/;

export interface N8nClient {
  trigger(input: {
    path: string;
    runId: string;
    workflow: string;
    input: Record<string, unknown>;
    callbackUrl: string | null;
    timeoutMs: number;
  }): Promise<N8nTriggerResult>;
  /** Vérifie que l'instance répond (et que la clé API est valide si elle est fournie). */
  health(): Promise<{ ok: boolean; message: string }>;
}

export function createN8nClient(config: N8nConfig): N8nClient {
  const fetchImpl = config.fetchImpl ?? fetch;
  const base = config.baseUrl.replace(/\/+$/, "");
  return {
    async trigger({ path, runId, workflow, input, callbackUrl, timeoutMs }) {
      if (!PATH_PATTERN.test(path) || path.includes("..")) {
        throw new N8nError("Chemin de webhook invalide.", false);
      }
      const body = JSON.stringify({
        runId,
        workflow,
        input,
        callbackUrl,
        requestedAt: new Date().toISOString(),
      });
      const timestamp = Math.floor(Date.now() / 1000);
      let response: Response;
      try {
        response = await fetchImpl(`${base}/webhook/${path}`, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "User-Agent": "PrimeoCommandCenter/1.0",
            [TIMESTAMP_HEADER]: String(timestamp),
            [SIGNATURE_HEADER]: signPayload(config.signingSecret, timestamp, body),
          },
          body,
        });
      } catch (error) {
        const timeout = error instanceof Error && error.name === "TimeoutError";
        throw new N8nError(timeout ? "n8n n'a pas répondu à temps." : "n8n est injoignable.", true);
      }
      const text = (await response.text()).slice(0, 200_000);
      if (response.status === 404) {
        throw new N8nError(
          "Webhook n8n introuvable : le workflow est-il actif et le chemin exact ?",
          false,
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new N8nError("n8n a refusé l'appel (authentification).", false);
      }
      if (response.status === 429 || response.status >= 500) {
        throw new N8nError(`n8n a répondu ${response.status}.`, true);
      }
      if (!response.ok) throw new N8nError(`n8n a répondu ${response.status}.`, false);
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      const status = (json as { status?: unknown } | null)?.status;
      if (status === "succeeded" || status === "failed") {
        const payload = json as { output?: unknown; error?: unknown };
        return {
          kind: "final",
          status,
          output: payload.output ?? null,
          error: status === "failed" ? String(payload.error ?? "Le workflow a échoué.") : null,
        };
      }
      return { kind: "accepted" };
    },

    async health() {
      try {
        const headers: Record<string, string> = { Accept: "application/json" };
        if (config.apiKey) headers["X-N8N-API-KEY"] = config.apiKey;
        const response = await fetchImpl(
          config.apiKey ? `${base}/api/v1/workflows?limit=1` : `${base}/healthz`,
          { headers, redirect: "error", signal: AbortSignal.timeout(8000) },
        );
        if (response.status === 401 || response.status === 403) {
          return { ok: false, message: "n8n répond mais refuse la clé API." };
        }
        return response.ok
          ? { ok: true, message: "n8n répond." }
          : { ok: false, message: `n8n a répondu ${response.status}.` };
      } catch {
        return { ok: false, message: "n8n est injoignable." };
      }
    },
  };
}
