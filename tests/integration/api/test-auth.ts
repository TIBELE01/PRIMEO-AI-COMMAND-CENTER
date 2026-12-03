import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { createAccessTokenVerifier } from "../../../apps/api/src/modules/authentication/access-token";
import type { UserProfile } from "../../../apps/api/src/modules/authentication/user-profile";

export const TEST_SUPABASE_URL = "https://projet-test.supabase.co";
export const EXECUTIVE_ID = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";

export const TEST_PROFILES: Record<string, UserProfile> = {
  [EXECUTIVE_ID]: {
    id: EXECUTIVE_ID,
    email: "pdg@primeo.test",
    fullName: "Président Primeo",
    role: "executive",
    isActive: true,
    mfaRequired: true,
  },
};

/** Authentification de test : vraies signatures ES256, clés générées à la volée, aucun réseau. */
export async function createTestAuth() {
  const pair = await generateKeyPair("ES256");
  const publicJwk = { ...(await exportJWK(pair.publicKey)), kid: "cle-test", alg: "ES256" };
  const privateKey: CryptoKey = pair.privateKey;

  return {
    verifyAccessToken: createAccessTokenVerifier({
      supabaseUrl: TEST_SUPABASE_URL,
      keys: createLocalJWKSet({ keys: [publicJwk] }),
    }),
    loadUserProfile: async (_accessToken: string, userId: string) => TEST_PROFILES[userId] ?? null,
    async token(userId = EXECUTIVE_ID): Promise<string> {
      return new SignJWT({ aal: "aal1" })
        .setProtectedHeader({ alg: "ES256", kid: "cle-test" })
        .setSubject(userId)
        .setIssuer(`${TEST_SUPABASE_URL}/auth/v1`)
        .setAudience("authenticated")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
    },
  };
}
