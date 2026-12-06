import { loadEnvironment } from "@primeo/security/secrets";

/** Configuration de l'API, validée au démarrage par le module central @primeo/security/secrets. */
export interface ApiEnv {
  NODE_ENV: "development" | "test" | "production";
  LOG_LEVEL: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  API_HOST: string;
  API_PORT: number;
  APP_URL: string;
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  /** Clé de service : active le stockage des erreurs et les notifications système. Optionnelle. */
  SUPABASE_SECRET_KEY?: string;
  /** Clés des fournisseurs d'IA (au moins une est nécessaire pour résumer la mémoire des agents). */
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  /** Voix (ElevenLabs) : transcription et synthèse. Désactivée sans clé. */
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_VOICE_ID: string;
  /** Clé maîtresse AES-256 du coffre de secrets (base64, 32 octets). Sans elle, le coffre est désactivé. */
  SECRETS_ENCRYPTION_KEY?: string;
  SECRETS_ENCRYPTION_KEY_VERSION: number;
}

/**
 * Valide la configuration. Lève une `EnvironmentValidationError` explicite (sans jamais
 * afficher de valeur) : l'API refuse de démarrer plutôt que de fonctionner mal configurée.
 */
export function parseApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const env = loadEnvironment("api", source);
  return {
    NODE_ENV: env.NODE_ENV ?? "development",
    LOG_LEVEL: env.LOG_LEVEL ?? "info",
    API_HOST: env.API_HOST ?? "127.0.0.1",
    API_PORT: env.API_PORT ?? 4000,
    APP_URL: env.APP_URL ?? "http://localhost:3000",
    // Variables obligatoires pour l'API : leur présence est garantie par loadEnvironment.
    SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL!,
    SUPABASE_PUBLISHABLE_KEY: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    ...(env.SUPABASE_SECRET_KEY ? { SUPABASE_SECRET_KEY: env.SUPABASE_SECRET_KEY } : {}),
    ...(env.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY } : {}),
    ...(env.OPENAI_API_KEY ? { OPENAI_API_KEY: env.OPENAI_API_KEY } : {}),
    ...(env.DEEPSEEK_API_KEY ? { DEEPSEEK_API_KEY: env.DEEPSEEK_API_KEY } : {}),
    ...(env.ELEVENLABS_API_KEY ? { ELEVENLABS_API_KEY: env.ELEVENLABS_API_KEY } : {}),
    ELEVENLABS_VOICE_ID: env.ELEVENLABS_VOICE_ID ?? "21m00Tcm4TlvDq8ikWAM",
    ...(env.SECRETS_ENCRYPTION_KEY ? { SECRETS_ENCRYPTION_KEY: env.SECRETS_ENCRYPTION_KEY } : {}),
    SECRETS_ENCRYPTION_KEY_VERSION: Number(env.SECRETS_ENCRYPTION_KEY_VERSION ?? 1),
  };
}
