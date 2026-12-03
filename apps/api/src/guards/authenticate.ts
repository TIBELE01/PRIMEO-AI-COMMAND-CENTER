import { AppError } from "@primeo/shared";
import type { FastifyRequest } from "fastify";
import { isTokenRejection, type AccessTokenVerifier } from "../modules/authentication/access-token";
import type { UserProfile, UserProfileLoader } from "../modules/authentication/user-profile";

export interface AuthenticatedUser extends UserProfile {
  accessToken: string;
  assuranceLevel: "aal1" | "aal2";
  /** Identifiant de la session Supabase du jeton (absent des anciens jetons). */
  sessionId: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    currentUser: AuthenticatedUser | null;
  }
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) {
    return null;
  }
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

/**
 * Garde des routes privées. Les refus passent par le gestionnaire d'erreurs central :
 *  - 401 si le jeton est absent, invalide ou expiré ;
 *  - 403 si l'utilisateur n'a pas de profil applicatif actif ;
 *  - 503 (rapporté) si la vérification elle-même est impossible.
 */
export function createAuthenticationGuard(dependencies: {
  verifyAccessToken: AccessTokenVerifier;
  loadUserProfile: UserProfileLoader;
}) {
  return async function requireAuthenticatedUser(request: FastifyRequest) {
    const token = bearerToken(request);
    if (!token) {
      throw new AppError("unauthorized", "Jeton absent.", {
        userMessage: "Authentification requise.",
      });
    }

    let verified;
    try {
      verified = await dependencies.verifyAccessToken(token);
    } catch (error) {
      if (!isTokenRejection(error)) {
        // Panne de notre côté (ex. clés publiques injoignables) : rapportée, jamais présentée comme une session expirée.
        throw new AppError("dependency_unavailable", "Vérification du jeton impossible.", {
          cause: error,
        });
      }
      throw new AppError("unauthorized", "Jeton refusé.", {
        userMessage: "Session invalide ou expirée.",
        cause: error,
      });
    }

    const profile = await dependencies.loadUserProfile(token, verified.userId);
    if (!profile || !profile.isActive) {
      throw new AppError("forbidden", "Profil absent ou inactif.", {
        userMessage: "Accès non autorisé.",
      });
    }

    request.currentUser = {
      ...profile,
      accessToken: token,
      assuranceLevel: verified.assuranceLevel,
      sessionId: verified.sessionId,
    };
  };
}
