import type { ErrorReporter } from "@primeo/integrations/monitoring";
import { clientErrorReportSchema, MAX_CLIENT_ERROR_BODY_BYTES } from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { errorResponses } from "../../core/responses";

/**
 * Réception des erreurs survenues dans le navigateur. Point d'entrée PUBLIC (une erreur peut
 * survenir avant la connexion) donc durci : corps borné, schéma strict, débit limité par IP,
 * contenu traité comme non fiable (jamais exécuté, purgé des secrets avant stockage).
 */
export const registerClientErrorRoutes: ApiModule<{ reporter: ErrorReporter }> = (
  app,
  _context,
  { reporter },
) => {
  app.post(
    "/client-errors",
    {
      bodyLimit: MAX_CLIENT_ERROR_BODY_BYTES,
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
      schema: {
        tags: ["Supervision"],
        summary: "Signaler une erreur du navigateur",
        description:
          "Public (une erreur peut survenir avant la connexion). Corps limité à 16 Ko, 30 requêtes par minute et par adresse.",
        body: clientErrorReportSchema,
        response: {
          202: z.object({ accepted: z.literal(true) }),
          ...errorResponses(400, 413),
        },
      },
    },
    async (request, reply) => {
      const report = request.body;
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
};
