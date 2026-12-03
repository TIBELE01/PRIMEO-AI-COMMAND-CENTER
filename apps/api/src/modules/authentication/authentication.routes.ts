import { currentUserSchema } from "@primeo/shared";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

/** Routes du module d'authentification (la connexion elle-même est gérée par Supabase Auth). */
export const registerAuthenticationRoutes: ApiModule = (app, { requireUser }) => {
  app.get(
    "/me",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Authentification"],
        summary: "Personne connectée",
        description:
          "Identité, rôle et état de la double authentification, lus sous les règles d'accès (RLS) de la personne.",
        security: [{ bearerAuth: [] }],
        response: { 200: currentUserSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        mfa: { required: user.mfaRequired, satisfied: user.assuranceLevel === "aal2" },
      };
    },
  );
};
