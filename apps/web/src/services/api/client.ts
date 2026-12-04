import "server-only";

import { errorResponseSchema, type FieldIssue } from "@primeo/shared";
import type { z } from "zod";
import { getAccessToken } from "@/services/auth/access-token";
import { API_URL } from "@/utils/env";

/**
 * Échec d'un appel à l'API interne, sous une forme unique : le statut et le code distinguent
 * session expirée, refus, validation et panne ; `userMessage` est affichable tel quel.
 */
export class ApiError extends Error {
  readonly status: number | null;
  readonly code: string;
  readonly userMessage: string;
  readonly requestId: string | undefined;
  readonly details: FieldIssue[];

  constructor(options: {
    status: number | null;
    code: string;
    message: string;
    userMessage: string;
    requestId?: string | undefined;
    details?: FieldIssue[] | undefined;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.userMessage = options.userMessage;
    this.requestId = options.requestId;
    this.details = options.details ?? [];
  }

  /** Erreur d'usage (4xx) dont le message fourni par l'API peut être montré à l'utilisateur. */
  get isClientFault(): boolean {
    return this.status !== null && this.status >= 400 && this.status < 500;
  }
}

export interface CallOptions<S extends z.ZodType> {
  /** Schéma de la réponse : l'appel échoue si l'API ne respecte pas son contrat. */
  schema: S;
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Envoi multipart (dépôt de fichier) : exclusif avec `body`. */
  form?: FormData;
  timeoutMs?: number;
}

/**
 * Appel typé de l'API interne, au nom de la personne connectée (jeton de session).
 * Valide la réponse avec le schéma partagé et convertit toute erreur en `ApiError`.
 * Réservé au serveur : le jeton ne doit jamais atteindre le navigateur.
 */
export async function callApi<S extends z.ZodType>(
  path: string,
  options: CallOptions<S>,
): Promise<z.output<S>> {
  const token = await getAccessToken();
  if (!token) {
    throw new ApiError({
      status: 401,
      code: "unauthorized",
      message: "Session absente ou expirée.",
      userMessage: "Votre session a expiré. Reconnectez-vous.",
    });
  }

  const url = new URL(path, API_URL);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(options.form
        ? { body: options.form }
        : options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
    });
  } catch (error) {
    throw new ApiError({
      status: null,
      code: "api_unreachable",
      message: `API injoignable : ${error instanceof Error ? error.message : String(error)}`,
      userMessage: "Le service est momentanément injoignable. Réessayez dans un instant.",
    });
  }

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = errorResponseSchema.safeParse(payload);
    throw new ApiError({
      status: response.status,
      code: parsed.success ? parsed.data.error : "http_error",
      message: `L'API a répondu ${response.status}${parsed.success ? ` (${parsed.data.error})` : ""}.`,
      userMessage: parsed.success
        ? parsed.data.message
        : "Une erreur inattendue est survenue. Réessayez dans un instant.",
      requestId: parsed.success ? parsed.data.requestId : undefined,
      details: parsed.success ? parsed.data.details : undefined,
    });
  }

  const result = options.schema.safeParse(payload);
  if (!result.success) {
    // L'API ne respecte pas son contrat : défaut de développement, jamais silencieux.
    throw new ApiError({
      status: response.status,
      code: "invalid_response",
      message: `Réponse de l'API non conforme au contrat (${path}) : ${result.error.issues[0]?.message ?? "?"}.`,
      userMessage: "Une erreur inattendue est survenue. L'équipe technique en a été informée.",
    });
  }
  return result.data;
}
