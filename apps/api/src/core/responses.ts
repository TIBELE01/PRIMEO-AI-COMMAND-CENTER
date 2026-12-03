import { errorResponseSchema } from "@primeo/shared";

/** Codes d'erreur courants d'une route, au format attendu par `schema.response`. */
type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 503;

export function errorResponses<const T extends ErrorStatus[]>(
  ...statuses: T
): { [K in T[number]]: typeof errorResponseSchema } {
  const entries = [...new Set<ErrorStatus>([...statuses, 429, 500])].map(
    (status) => [status, errorResponseSchema] as const,
  );
  return Object.fromEntries(entries) as never;
}

/** Réponses d'erreur d'une route privée (authentification requise). */
export function privateErrorResponses<const T extends ErrorStatus[]>(...statuses: T) {
  return errorResponses(401, 403, ...statuses);
}
