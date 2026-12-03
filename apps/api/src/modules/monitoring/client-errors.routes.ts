import type { ErrorReporter } from "@primeo/integrations/monitoring";
import { clientErrorReportSchema, MAX_CLIENT_ERROR_BODY_BYTES, AppError } from "@primeo/shared";
import type { FastifyInstance } from "fastify";

/**
 * Réception des erreurs survenues dans le navigateur. Point d'entrée PUBLIC (une erreur peut
 * survenir avant la connexion) donc durci : corps borné, schéma strict, débit limité par IP,
 * contenu traité comme non fiable (jamais exécuté, purgé des secrets avant stockage).
 */
export function registerClientErrorRoutes(app: FastifyInstance, reporter: ErrorReporter): void {
  app.post(
    "/client-errors",
    {
      bodyLimit: MAX_CLIENT_ERROR_BODY_BYTES,
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const parsed = clientErrorReportSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError("validation_error", "Rapport d'erreur client invalide.");
      }
      const report = parsed.data;
      const error = new Error(report.message);
      error.name = report.name || "ClientError";
      if (report.stack) error.stack = report.stack;
      // La source est imposée par le serveur : un client ne peut pas se faire passer pour l'API.
      reporter.report(error, {
        route: report.route ?? "",
        context: { origin: "web-client", kind: report.kind, digest: report.digest },
      });
      return reply.status(202).send({ accepted: true });
    },
  );
}
