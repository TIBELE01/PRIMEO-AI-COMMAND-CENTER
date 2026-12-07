import {
  createSecretVault,
  type SecretVault,
  type TypedSupabaseClient,
} from "@primeo/integrations/supabase";
import { SecretCipher } from "@primeo/security/secrets";
import type { IntegrationConfig } from "@primeo/orchestration";
import type { ZohoDataCenter } from "@primeo/integrations/zoho";
import type { ApiEnv } from "./env";

/** Coffre de secrets chiffrés, ou `null` sans clé de service. Partagé par l'API et le moteur de traitement. */
export function createVaultFromEnv(
  env: ApiEnv,
  client: TypedSupabaseClient | null,
): SecretVault | null {
  if (!client) return null;
  return createSecretVault({
    client,
    cipher: env.SECRETS_ENCRYPTION_KEY
      ? new SecretCipher({
          keys: { [env.SECRETS_ENCRYPTION_KEY_VERSION]: env.SECRETS_ENCRYPTION_KEY },
          currentVersion: env.SECRETS_ENCRYPTION_KEY_VERSION,
        })
      : null,
    currentKeyVersion: env.SECRETS_ENCRYPTION_KEY_VERSION,
  });
}

/**
 * Connecteurs externes issus de l'environnement. Un connecteur sans toutes ses variables reste absent :
 * les outils qui en dépendent répondent alors « non configuré » au lieu d'échouer en silence.
 */
export function buildIntegrationConfig(
  env: ApiEnv,
  vault: () => SecretVault | null,
): IntegrationConfig {
  return {
    ...(env.N8N_BASE_URL && env.N8N_WEBHOOK_SIGNING_SECRET
      ? {
          n8n: {
            baseUrl: env.N8N_BASE_URL,
            signingSecret: env.N8N_WEBHOOK_SIGNING_SECRET,
            apiKey: env.N8N_API_KEY,
            apiPublicUrl: env.API_PUBLIC_URL,
          },
        }
      : {}),
    ...(env.ZOHO_CLIENT_ID && env.ZOHO_CLIENT_SECRET && env.ZOHO_REFRESH_TOKEN
      ? {
          zoho: {
            clientId: env.ZOHO_CLIENT_ID,
            clientSecret: env.ZOHO_CLIENT_SECRET,
            refreshToken: env.ZOHO_REFRESH_TOKEN,
            dataCenter: (env.ZOHO_DATA_CENTER as ZohoDataCenter | undefined) ?? "com",
            booksOrganizationId: env.ZOHO_BOOKS_ORGANIZATION_ID,
          },
        }
      : {}),
    readVaultSecret: async (integration, name) => {
      const current = vault();
      return current ? current.reveal({ integration, name }) : null;
    },
  };
}
