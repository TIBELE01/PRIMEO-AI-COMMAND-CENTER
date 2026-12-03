import type { ClientErrorReport } from "@primeo/shared";

const MAX_REPORTS_PER_SESSION = 20;
const sent = new Set<string>();

type Kind = ClientErrorReport["kind"];

/**
 * Envoie une erreur du navigateur au serveur. Ne lève jamais (le rapport ne doit pas provoquer
 * une nouvelle erreur), ne répète pas deux fois la même erreur et plafonne le nombre d'envois par session.
 * `keepalive` permet à l'envoi d'aboutir même si la page se ferme juste après.
 */
export function reportClientError(
  error: unknown,
  options: { kind: Kind; digest?: string | undefined },
): void {
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    const key = `${err.name}|${err.message}`;
    if (sent.has(key) || sent.size >= MAX_REPORTS_PER_SESSION) return;
    sent.add(key);

    const report: ClientErrorReport = {
      name: err.name.slice(0, 100) || "Error",
      message: err.message.slice(0, 1000),
      kind: options.kind,
      route: window.location.pathname.slice(0, 300),
      ...(err.stack ? { stack: err.stack.slice(0, 6000) } : {}),
      ...(options.digest ? { digest: options.digest.slice(0, 100) } : {}),
    };
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Rien à faire : le rapport est un effort best-effort.
  }
}

/** Réservé aux tests. */
export function resetReportedErrors(): void {
  sent.clear();
}
