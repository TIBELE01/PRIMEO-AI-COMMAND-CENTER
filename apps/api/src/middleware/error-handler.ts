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
export function registerErrorHandling(app: FastifyInstance, reporter: ErrorReporter): void {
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
