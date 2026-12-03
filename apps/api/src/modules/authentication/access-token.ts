import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface VerifiedAccessToken {
  userId: string;
  /** Niveau d'authentification : aal2 = double authentification effectuée. */
  assuranceLevel: "aal1" | "aal2";
  /** Session Supabase à laquelle appartient le jeton (claim `session_id`). */
  sessionId: string | null;
}

/** Jeton mal formé ou incomplet : c'est le jeton qui est en cause, pas notre infrastructure. */
export class InvalidAccessTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidAccessTokenError";
  }
}

/**
 * Vrai si l'erreur signifie « ce jeton est refusé » (signature, expiration, émetteur…).
 * Faux pour une panne de notre côté (clés publiques injoignables, bug) : ce n'est pas la faute
 * de l'utilisateur et ne doit pas se déguiser en « session expirée ».
 */
export function isTokenRejection(error: unknown): boolean {
  if (error instanceof InvalidAccessTokenError) return true;
  return error instanceof errors.JOSEError && error.code !== "ERR_JWKS_TIMEOUT";
}

export type AccessTokenVerifier = (token: string) => Promise<VerifiedAccessToken>;

/**
 * Vérifie un jeton d'accès Supabase LOCALEMENT : signature (clés publiques du projet),
 * émetteur, audience et expiration. Aucun appel réseau par requête (clés mises en cache).
 */
export function createAccessTokenVerifier(options: {
  supabaseUrl: string;
  keys?: JWTVerifyGetKey;
}): AccessTokenVerifier {
  const issuer = `${options.supabaseUrl.replace(/\/$/, "")}/auth/v1`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  return async (token) => {
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience: "authenticated",
      algorithms: ["ES256", "RS256"],
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      throw new InvalidAccessTokenError("Jeton sans identifiant d'utilisateur.");
    }
    return {
      userId: payload.sub,
      assuranceLevel: payload.aal === "aal2" ? "aal2" : "aal1",
      sessionId: typeof payload.session_id === "string" ? payload.session_id : null,
    };
  };
}
