import type { ErrorReporter } from "@primeo/integrations/monitoring";
import { DatabaseError } from "@primeo/integrations/supabase";
import { AppError, normalizeError, toErrorResponse } from "@primeo/shared";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import type { FastifyInstance } from "fastify";
import { fromDatabaseError } from "../core/database-errors";

/**
 * Gestion centralisée des erreurs de l'API.
 *  - Toute erreur est ramenée à une `AppError` ; le client ne reçoit que son code, un message
 *    français sûr et l'identifiant de requête (`requestId`, aussi en en-tête `x-request-id`).
 *  - Les défauts du système (5xx) sont rapportés (journal, base, notification si fatale) ;
 *    les erreurs d'usage (4xx) ne le sont pas.
 *  - Le détail technique ne sort jamais de l'API.
 */
export function registerErrorHandling(
  app: FastifyInstance,
  reporter: ErrorReporter,
  hooks: {
    /** Appelé quand la base refuse une action pour dépassement de quota (P68), pour le journaliser. */
    onQuotaViolation?: (violation: {
      agentId: string;
      missionId: string | null;
      code: string;
      limit: number | null;
      current: number | null;
    }) => Promise<void>;
  } = {},
): void {
  app.setNotFoundHandler((request, reply) => {
    void reply.status(404).send({
      ...toErrorResponse(normalizeError({ statusCode: 404 }), request.id),
      message: `Route introuvable : ${request.method} ${request.url.split("?")[0]}`,
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const appError = hasZodFastifySchemaValidationErrors(error)
      ? new AppError("validation_error", "Requête invalide.", {
          cause: error,
          details: error.validation.map((issue) => ({
            field: issue.instancePath.replace(/^\//, "").replaceAll("/", "."),
            message: issue.message ?? "Valeur invalide.",
          })),
        })
      : error instanceof DatabaseError
        ? fromDatabaseError(error)
        : normalizeError(error);
    if (error instanceof DatabaseError && error.code === "P0429" && hooks.onQuotaViolation) {
      // La transaction refusée est annulée : le dépassement est donc signalé ici, hors transaction.
      try {
        const detail = JSON.parse(error.details ?? "{}") as Record<string, unknown>;
        if (typeof detail.agentId === "string") {
          void hooks
            .onQuotaViolation({
              agentId: detail.agentId,
              missionId: typeof detail.missionId === "string" ? detail.missionId : null,
              code: typeof detail.code === "string" ? detail.code : "active_missions",
              limit: typeof detail.limit === "number" ? detail.limit : null,
              current: typeof detail.current === "number" ? detail.current : null,
            })
            .catch(() => undefined);
        }
      } catch {
        // détail illisible : le refus lui-même reste appliqué
      }
    }
    if (appError.isServerFault) {
      reporter.report(error, {
        requestId: request.id,
        route: request.routeOptions.url ?? request.url.split("?")[0] ?? "",
        context: { method: request.method },
      });
    } else {
      request.log.info({ code: appError.code, status: appError.statusCode }, "Requête refusée");
    }
    void reply.status(appError.statusCode).send(toErrorResponse(appError, request.id));
  });
}
