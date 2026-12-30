import { randomUUID } from "node:crypto";
import { createAIEngineFromEnvironment, type AIEngine } from "@primeo/ai-engine";
import {
  createBuiltinToolRegistry,
  createRuntimeExtensions,
  type OutputGuard,
  type ToolRegistry,
  type ToolServices,
} from "@primeo/agent-system";
import rateLimit from "@fastify/rate-limit";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { registerOpenApi, registerOpenApiRoute } from "./core/openapi";
import Fastify, { type FastifyInstance, type FastifyLoggerOptions } from "fastify";
import { createElevenLabsClient } from "@primeo/integrations/external-apis";
import { registerVoiceRoutes, type VoiceServiceProvider } from "./modules/voice/voice.routes";
import type { ApiEnv } from "./config/env";
import { createBackendErrorReporter, type ErrorReporter } from "@primeo/integrations/monitoring";
import {
  createAccessStore,
  createAppSettingsStore,
  createAgentMemoryStore,
  createAgentRuntimeStore,
  createGovernanceStore,
  createConversationStore,
  createWorkspaceStore,
  createAgentStore,
  createMissionStore,
  createMissionOperationsStore,
  createJobStore,
  createToolMatrixStore,
  createAgentTemplateStore,
  createFileStore,
  createNotificationReader,
  createProfileStore,
  createExecutiveStore,
  createSafeguardsStore,
  createConnectorJobStore,
  createConnectorStore,
  createOpenCodeStore,
  createServiceClient,
  createUserClient,
  type NotificationReader,
  type OpenCodeStore,
} from "@primeo/integrations/supabase";
import { createIntegrationToolServices, type IntegrationConfig } from "@primeo/orchestration";
import { createAuthenticationGuard } from "./guards/authenticate";
import { createPermissionGuard } from "./guards/permissions";
import {
  createAccessTokenVerifier,
  type AccessTokenVerifier,
} from "./modules/authentication/access-token";
import { registerAuthenticationRoutes } from "./modules/authentication/authentication.routes";
import {
  createUserProfileLoader,
  type UserProfileLoader,
} from "./modules/authentication/user-profile";
import { registerErrorHandling } from "./middleware/error-handler";
import { registerSecurity } from "./middleware/security";
import { registerClientErrorRoutes } from "./modules/monitoring/client-errors.routes";
import { registerHealthRoutes } from "./modules/health/health.routes";
import { registerProfileRoutes, type ProfileStoreFactory } from "./modules/profile/profile.routes";
import { registerAccessRoutes, type AccessStoreFactory } from "./modules/access/access.routes";
import {
  registerSettingsRoutes,
  type AppSettingsStoreFactory,
} from "./modules/settings/settings.routes";
import {
  registerAgentMemoryRoutes,
  type MemoryStoreFactory,
} from "./modules/agents/agent-memory.routes";
import {
  registerAgentRuntimeRoutes,
  type RuntimeStoreFactory,
  type TemplateStoreFactory,
} from "./modules/agents/agent-runtime.routes";
import {
  registerCommunicationRoutes,
  type ConversationStoreFactory,
} from "./modules/communication/communication.routes";
import {
  registerWorkspaceRoutes,
  type WorkspaceStoreFactory,
} from "./modules/communication/workspace.routes";
import {
  registerMissionRoutes,
  type MissionStoreFactory,
} from "./modules/missions/missions.routes";
import {
  registerMissionOperationsRoutes,
  type MissionOperationsStoreFactory,
} from "./modules/missions/mission-operations.routes";
import { registerAgentRoutes, type AgentStoreFactory } from "./modules/agents/agents.routes";
import { registerFileRoutes, type FileStoreFactory } from "./modules/files/files.routes";
import {
  registerGovernanceRoutes,
  type GovernanceStoreFactory,
} from "./modules/governance/governance.routes";
import {
  registerOperationsRoutes,
  type JobStoreFactory,
  type ToolMatrixStoreFactory,
} from "./modules/operations/operations.routes";
import { registerAbuseProtection, type AbuseOptions } from "./middleware/abuse-protection";
import {
  registerSafeguardsRoutes,
  type SafeguardsStoreFactory,
  type SecretVaultProvider,
} from "./modules/safeguards/safeguards.routes";
import {
  registerExecutiveRoutes,
  type ExecutiveStoreFactory,
} from "./modules/executive/executive.routes";
import {
  registerIntegrationsRoutes,
  type ConnectorStoreFactory,
} from "./modules/integrations/integrations.routes";
import { buildIntegrationConfig, createVaultFromEnv } from "./config/integrations";
import { registerNotificationRoutes } from "./modules/notifications/notifications.routes";
import { registerOpenCodeRoutes } from "./modules/opencode/opencode.routes";
import { registerConnectorRoutes } from "./modules/opencode/connector.routes";

declare module "fastify" {
  interface FastifyInstance {
    errorReporter: ErrorReporter;
  }
}

function loggerOptions(env: ApiEnv): FastifyLoggerOptions | false {
  if (env.NODE_ENV === "test") {
    return false;
  }
  // Les en-têtes porteurs de secrets ne sont jamais journalisés.
  const redact = {
    paths: ["req.headers.authorization", "req.headers.cookie"],
    censor: "[secret masqué]",
  };
  if (env.NODE_ENV === "development") {
    return {
      level: env.LOG_LEVEL,
      redact,
      transport: { target: "pino-pretty" },
    } as FastifyLoggerOptions;
  }
  return { level: env.LOG_LEVEL, redact } as FastifyLoggerOptions;
}

/** Dépendances externes remplaçables (notamment dans les tests). */
export interface AppDependencies {
  verifyAccessToken: AccessTokenVerifier;
  loadUserProfile: UserProfileLoader;
  /** Lecteur de notifications agissant au nom de l'utilisateur dont le jeton est fourni. */
  createNotificationReader: (accessToken: string) => NotificationReader;
  /** Accès au profil et aux sessions de la personne connectée. */
  createProfileStore: ProfileStoreFactory;
  /** Utilisateurs, invitations, rôles et permissions (au nom de la personne connectée). */
  createAccessStore: AccessStoreFactory;
  /** Configuration dynamique (au nom de la personne connectée). */
  createAppSettingsStore: AppSettingsStoreFactory;
  /** Fichiers et stockage (au nom de la personne connectée). */
  createFileStore: FileStoreFactory;
  createAgentStore: AgentStoreFactory;
  createMissionStore: MissionStoreFactory;
  createMissionOperationsStore: MissionOperationsStoreFactory;
  createJobStore: JobStoreFactory;
  createToolMatrixStore: ToolMatrixStoreFactory;
  createSafeguardsStore: SafeguardsStoreFactory;
  /** Pilotage exécutif : tableau de bord, alertes, rapports, performance, réunions. */
  createExecutiveStore: ExecutiveStoreFactory;
  /** Workflows n8n, serveurs MCP et connecteurs (P76–P77). */
  createConnectorStore: ConnectorStoreFactory;
  /** Connecteurs externes issus de l'environnement (tests : remplaçable). */
  integrationConfig?: IntegrationConfig;
  /** Services d'outils n8n / Zoho / MCP des agents invoqués par la personne connectée. */
  createIntegrationServices?: (accessToken: string) => Partial<ToolServices>;
  /** Contrôle des sorties appliqué aux livrables. */
  createOutputGuard: (accessToken: string) => OutputGuard;
  /** Coffre de secrets chiffrés ; `null` sans clé de service. */
  secretVault: SecretVaultProvider;
  createAgentMemoryStore: MemoryStoreFactory;
  createAgentRuntimeStore: RuntimeStoreFactory;
  createGovernanceStore: GovernanceStoreFactory;
  createConversationStore: ConversationStoreFactory;
  createWorkspaceStore: WorkspaceStoreFactory;
  /** Service vocal ElevenLabs ; `null` sans clé (la voix est alors désactivée). */
  voice: VoiceServiceProvider;
  createAgentTemplateStore: TemplateStoreFactory;
  /** Registre des outils des agents (par défaut : les outils de base). */
  toolRegistry: ToolRegistry;
  /** Moteur d'IA (résumé de la mémoire). Par défaut : construit depuis les clés de l'environnement. */
  aiEngine: AIEngine;
  /** Rapport centralisé des erreurs (journal, base, notifications). */
  errorReporter: ErrorReporter;
  /** Seuils anti-abus (tests). */
  abuseLimits?: Partial<AbuseOptions>;
  /** Pont Primeo Link (OpenCode) ; `null` le désactive ; par défaut créé si la clé de service existe. */
  opencodeStore?: OpenCodeStore | null;
}

/**
 * Construit l'application Fastify sans la démarrer.
 * Séparé de `main.ts` pour pouvoir être testé sans ouvrir de port réseau.
 */
export async function buildApp(
  env: ApiEnv,
  overrides: Partial<AppDependencies> = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(env),
    // Derrière le proxy de l'hébergeur (un saut) : l'adresse réelle du client sert aux limites anti-abus.
    trustProxy: env.NODE_ENV === "production" ? (_address: string, hop: number) => hop <= 1 : false,
    bodyLimit: 1_048_576,
    // Identifiant de requête : repris de l'en-tête s'il est bien formé, sinon généré.
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      return typeof incoming === "string" && /^[\w-]{8,64}$/.test(incoming)
        ? incoming
        : randomUUID();
    },
  });
  app.addHook("onSend", async (request, reply) => {
    void reply.header("x-request-id", request.id);
  });
  app.decorateRequest("currentUser", null);

  const serviceClient = env.SUPABASE_SECRET_KEY
    ? createServiceClient({ url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY })
    : null;
  const opencodeStore =
    overrides.opencodeStore !== undefined
      ? overrides.opencodeStore
      : serviceClient
        ? createOpenCodeStore(serviceClient)
        : null;
  const userClient = (accessToken: string) =>
    createUserClient({
      url: env.SUPABASE_URL,
      publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
      accessToken,
    });
  const toolRegistry = overrides.toolRegistry ?? createBuiltinToolRegistry();
  const dependencies: Omit<AppDependencies, "errorReporter" | "createProfileStore"> &
    Pick<Partial<AppDependencies>, "createProfileStore"> = {
    createAccessStore:
      overrides.createAccessStore ?? ((accessToken) => createAccessStore(userClient(accessToken))),
    createAppSettingsStore:
      overrides.createAppSettingsStore ??
      ((accessToken) => createAppSettingsStore(userClient(accessToken))),
    createAgentStore:
      overrides.createAgentStore ??
      ((accessToken, userId) => createAgentStore(userClient(accessToken), userId)),
    createMissionStore:
      overrides.createMissionStore ??
      ((accessToken) => createMissionStore(userClient(accessToken))),
    createMissionOperationsStore:
      overrides.createMissionOperationsStore ??
      ((accessToken) => createMissionOperationsStore(userClient(accessToken))),
    createJobStore:
      overrides.createJobStore ?? ((accessToken) => createJobStore(userClient(accessToken))),
    createToolMatrixStore:
      overrides.createToolMatrixStore ??
      ((accessToken, userId) => createToolMatrixStore(userClient(accessToken), userId)),
    createAgentMemoryStore:
      overrides.createAgentMemoryStore ??
      ((accessToken) => createAgentMemoryStore(userClient(accessToken))),
    createGovernanceStore:
      overrides.createGovernanceStore ??
      ((accessToken) =>
        createGovernanceStore(userClient(accessToken), (capability) => {
          const tool = toolRegistry.list().find((t) => t.capability === capability);
          return tool?.name ?? null;
        })),
    createAgentRuntimeStore:
      overrides.createAgentRuntimeStore ??
      ((accessToken) => createAgentRuntimeStore(userClient(accessToken))),
    createConversationStore:
      overrides.createConversationStore ??
      ((accessToken) => createConversationStore(userClient(accessToken))),
    voice:
      overrides.voice !== undefined
        ? overrides.voice
        : env.ELEVENLABS_API_KEY
          ? createElevenLabsClient({
              apiKey: env.ELEVENLABS_API_KEY,
              voiceId: env.ELEVENLABS_VOICE_ID,
            })
          : null,
    createWorkspaceStore:
      overrides.createWorkspaceStore ??
      ((accessToken) => createWorkspaceStore(userClient(accessToken))),
    createAgentTemplateStore:
      overrides.createAgentTemplateStore ??
      ((accessToken, userId) => createAgentTemplateStore(userClient(accessToken), userId)),
    createSafeguardsStore:
      overrides.createSafeguardsStore ??
      ((accessToken) => createSafeguardsStore(userClient(accessToken))),
    createExecutiveStore:
      overrides.createExecutiveStore ??
      ((accessToken) => createExecutiveStore(userClient(accessToken))),
    createOutputGuard:
      overrides.createOutputGuard ??
      ((accessToken) =>
        createRuntimeExtensions(createAgentRuntimeStore(userClient(accessToken))).outputs),
    secretVault: overrides.secretVault ?? (() => createVaultFromEnv(env, serviceClient)),
    createConnectorStore:
      overrides.createConnectorStore ??
      ((accessToken) => createConnectorStore(userClient(accessToken))),
    toolRegistry,
    aiEngine: overrides.aiEngine ?? createAIEngineFromEnvironment(env),
    createFileStore:
      overrides.createFileStore ??
      ((accessToken, userId) => createFileStore(userClient(accessToken), userId)),
    verifyAccessToken:
      overrides.verifyAccessToken ?? createAccessTokenVerifier({ supabaseUrl: env.SUPABASE_URL }),
    loadUserProfile:
      overrides.loadUserProfile ??
      createUserProfileLoader({
        supabaseUrl: env.SUPABASE_URL,
        publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
      }),
    createNotificationReader:
      overrides.createNotificationReader ??
      ((accessToken) =>
        createNotificationReader(
          createUserClient({
            url: env.SUPABASE_URL,
            publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
            accessToken,
          }),
        )),
  };
  dependencies.createProfileStore =
    overrides.createProfileStore ??
    ((accessToken, userId) =>
      createProfileStore(
        createUserClient({
          url: env.SUPABASE_URL,
          publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
          accessToken,
        }),
        userId,
      ));
  const errorReporter =
    overrides.errorReporter ??
    (() => {
      const { reporter, activeSinks } = createBackendErrorReporter({
        source: "api",
        logger: app.log as never,
        supabase: { url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY },
      });
      if (!activeSinks.includes("supabase")) {
        app.log.warn(
          "SUPABASE_SECRET_KEY absente : les erreurs sont journalisées mais pas stockées en base.",
        );
      }
      return reporter;
    })();
  const requireUser = createAuthenticationGuard(dependencies);
  const integrationConfig =
    overrides.integrationConfig ?? buildIntegrationConfig(env, dependencies.secretVault);
  const createIntegrationServices =
    overrides.createIntegrationServices ??
    ((accessToken: string): Partial<ToolServices> =>
      createIntegrationToolServices({
        store: createConnectorJobStore(userClient(accessToken)),
        config: integrationConfig,
      }));

  app.decorate("errorReporter", errorReporter);
  await registerSecurity(app, env);
  await app.register(rateLimit, { global: false });
  // Désactivé en test (des centaines de requêtes depuis une même adresse) sauf seuils explicites.
  if (env.NODE_ENV !== "test" || overrides.abuseLimits)
    registerAbuseProtection(app, {
      ...(overrides.abuseLimits ? { limits: overrides.abuseLimits } : {}),
      onEvent: (event) => {
        // Journal d'audit (adresse hachée) : best effort, jamais bloquant pour la requête.
        if (!serviceClient) return;
        void serviceClient
          .rpc(
            "security_event_record" as never,
            {
              p_action: event.action,
              p_outcome: "denied",
              p_actor_user_id: null,
              p_details: {
                client: event.client,
                route: event.route,
                method: event.method,
                detail: event.detail,
              },
            } as never,
          )
          .then(
            () => undefined,
            () => undefined,
          );
      },
    });
  // Validation et sérialisation pilotées par les schémas zod des routes ; documentation générée.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await registerOpenApi(app);
  registerErrorHandling(app, errorReporter, {
    ...(serviceClient
      ? {
          onQuotaViolation: (violation) =>
            createAgentRuntimeStore(serviceClient).reportQuotaViolation(violation),
        }
      : {}),
  });

  // Chaque module reçoit le même contexte : l'ajout d'un module = une ligne ici.
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const requirePermission = createPermissionGuard((accessToken) =>
    dependencies.createAccessStore(accessToken).myPermissions(),
  );
  const context = { requireUser, requirePermission };
  registerHealthRoutes(typed, context, { env });
  registerClientErrorRoutes(typed, context, { reporter: errorReporter });
  registerAuthenticationRoutes(typed, context);
  registerNotificationRoutes(typed, context, {
    createReader: dependencies.createNotificationReader,
  });
  registerProfileRoutes(typed, context, { createStore: dependencies.createProfileStore! });
  registerAccessRoutes(typed, context, { createStore: dependencies.createAccessStore });
  registerSettingsRoutes(typed, context, { createStore: dependencies.createAppSettingsStore });
  registerFileRoutes(typed, context, {
    createStore: dependencies.createFileStore,
    createSettingsReader: dependencies.createAppSettingsStore,
  });
  registerAgentRoutes(typed, context, { createStore: dependencies.createAgentStore });
  registerMissionRoutes(typed, context, {
    createStore: dependencies.createMissionStore,
    createAgentStore: dependencies.createAgentStore,
    opencodeStore: dependencies.opencodeStore ?? null,
  });
  registerMissionOperationsRoutes(typed, context, {
    createStore: dependencies.createMissionOperationsStore,
    createOutputGuard: dependencies.createOutputGuard,
  });
  registerOperationsRoutes(typed, context, {
    createStore: dependencies.createJobStore,
    createToolMatrixStore: dependencies.createToolMatrixStore,
    registry: dependencies.toolRegistry,
  });
  registerGovernanceRoutes(typed, context, {
    createStore: dependencies.createGovernanceStore,
    createRuntimeStore: dependencies.createAgentRuntimeStore,
    createJobStore: dependencies.createJobStore,
    createMemoryStore: dependencies.createAgentMemoryStore,
    registry: dependencies.toolRegistry,
  });
  registerExecutiveRoutes(typed, context, { createStore: dependencies.createExecutiveStore });
  registerSafeguardsRoutes(typed, context, {
    createStore: dependencies.createSafeguardsStore,
    vault: dependencies.secretVault,
  });
  registerAgentMemoryRoutes(typed, context, {
    createStore: dependencies.createAgentStore,
    createMemoryStore: dependencies.createAgentMemoryStore,
    createRuntimeStore: dependencies.createAgentRuntimeStore,
    engine: dependencies.aiEngine,
  });
  registerAgentRuntimeRoutes(typed, context, {
    createStore: dependencies.createAgentStore,
    createMemoryStore: dependencies.createAgentMemoryStore,
    createRuntimeStore: dependencies.createAgentRuntimeStore,
    createTemplateStore: dependencies.createAgentTemplateStore,
    engine: dependencies.aiEngine,
    registry: dependencies.toolRegistry,
    createIntegrationServices,
  });
  registerCommunicationRoutes(typed, context, {
    createStore: dependencies.createAgentStore,
    createMemoryStore: dependencies.createAgentMemoryStore,
    createRuntimeStore: dependencies.createAgentRuntimeStore,
    createConversationStore: dependencies.createConversationStore,
    engine: dependencies.aiEngine,
    registry: dependencies.toolRegistry,
    createIntegrationServices,
  });
  registerIntegrationsRoutes(typed, context, {
    createStore: dependencies.createConnectorStore,
    serviceStore: () => (serviceClient ? createConnectorJobStore(serviceClient) : null),
    config: integrationConfig,
    vaultEnabled: () => dependencies.secretVault() !== null,
  });
  registerWorkspaceRoutes(typed, context, {
    createWorkspaceStore: dependencies.createWorkspaceStore,
  });
  registerVoiceRoutes(typed, context, {
    voice: dependencies.voice,
    resolveVoice: async () => {
      if (dependencies.voice !== undefined) return dependencies.voice;
      if (env.ELEVENLABS_API_KEY) {
        return createElevenLabsClient({
          apiKey: env.ELEVENLABS_API_KEY,
          voiceId: env.ELEVENLABS_VOICE_ID,
        });
      }
      const vault = dependencies.secretVault();
      const apiKey = vault
        ? await vault.reveal({ integration: "elevenlabs", name: "api_key" })
        : null;
      return apiKey
        ? createElevenLabsClient({ apiKey, voiceId: env.ELEVENLABS_VOICE_ID })
        : null;
    },
    defaultVoiceId: env.ELEVENLABS_VOICE_ID,
  });
  registerOpenCodeRoutes(typed, context, { store: opencodeStore });
  registerConnectorRoutes(typed, context, { store: opencodeStore });
  registerOpenApiRoute(typed, context);

  return app;
}
