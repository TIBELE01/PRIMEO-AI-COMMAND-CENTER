import { z } from "zod";

/**
 * Forme unique de toutes les erreurs de l'API interne. Les routes la déclarent dans leurs
 * réponses (documentation OpenAPI) et le client web la valide pour afficher un message fiable.
 */
export const errorResponseSchema = z
  .object({
    error: z.string().describe("Code d'erreur stable (ex. validation_error, forbidden)."),
    message: z.string().describe("Message en français, affichable tel quel à l'utilisateur."),
    requestId: z.string().optional().describe("Identifiant de requête, à communiquer au support."),
    details: z
      .array(z.object({ field: z.string(), message: z.string() }))
      .optional()
      .describe("Champs invalides (erreurs de validation uniquement)."),
  })
  .meta({ id: "ErrorResponse" });

export type ErrorResponse = z.infer<typeof errorResponseSchema>;
