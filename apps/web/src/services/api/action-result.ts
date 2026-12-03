import type { FieldIssue } from "@primeo/shared";
import { ApiError } from "./client";

/**
 * Résultat d'une action serveur. Les actions ne lèvent JAMAIS d'exception vers le navigateur :
 * un échec revient sous forme de message clair (et, pour un formulaire, d'erreurs par champ).
 */
export type ActionResult<T> =
  { ok: true; data: T } | { ok: false; message: string; fieldErrors?: Record<string, string> };

function fieldErrors(details: FieldIssue[]): Record<string, string> | undefined {
  if (details.length === 0) return undefined;
  return Object.fromEntries(details.map((detail) => [detail.field, detail.message]));
}

/**
 * Exécute un appel d'API et le ramène à un `ActionResult`.
 *  - erreur d'usage (4xx) : le message de l'API est montré, avec les champs en cause ;
 *  - tout le reste : message générique, détail journalisé côté serveur avec la référence de requête.
 */
export async function runAction<T>(
  tag: string,
  fallbackMessage: string,
  fn: () => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof ApiError && error.isClientFault && error.status !== 401) {
      const errors = fieldErrors(error.details);
      return { ok: false, message: error.userMessage, ...(errors ? { fieldErrors: errors } : {}) };
    }
    console.error(`[${tag}] échec d'une action serveur`, {
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof ApiError ? { code: error.code, requestId: error.requestId } : {}),
    });
    return {
      ok: false,
      message:
        error instanceof ApiError && error.status === 401 ? error.userMessage : fallbackMessage,
    };
  }
}
