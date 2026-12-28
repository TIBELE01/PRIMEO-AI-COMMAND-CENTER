import type { ConnectorIdentity, OpenCodeStore } from "@primeo/integrations/supabase";
import {
  AppError,
  connectorAgentsSyncSchema,
  connectorClaimResponseSchema,
  connectorClaimSchema,
  connectorCompleteSchema,
  connectorHeartbeatResponseSchema,
  connectorHeartbeatSchema,
  connectorMessagesResponseSchema,
  connectorMessagesSchema,
  connectorPermissionsSyncSchema,
  connectorRequestsSyncSchema,
  connectorThreadListSchema,
  idParamsSchema,
  opencodeOkSchema,
} from "@primeo/shared";
import type { FastifyRequest, onRequestAsyncHookHandler } from "fastify";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { errorResponses } from "../../core/responses";
import { HEARTBEAT_SECONDS, POLL_SECONDS, SYNC_SECONDS } from "@primeo/integrations/supabase";

export interface ConnectorRoutesDependencies {
  store: OpenCodeStore | null;
}

const syncAckSchema = z
  .object({ ok: z.literal(true), count: z.number().int() })
  .meta({ id: "ConnectorSyncAck" });

/**
 * Routes appelées par le connecteur « Primeo Link » sur Termux (HTTPS sortant uniquement).
 * Authentification par jeton porteur propre au connecteur (haché SHA-256 en base), distinct
 * des sessions Supabase du fondateur. Aucune de ces routes n'est utilisée par le navigateur.
 */
export const registerConnectorRoutes: ApiModule<ConnectorRoutesDependencies> = (
  app,
  _context,
  { store },
) => {
  const tags = ["Primeo Link"];
  const security = [{ connectorBearerAuth: [] }];
  const identities = new WeakMap<FastifyRequest, ConnectorIdentity>();

  const requireStore = (): OpenCodeStore => {
    if (!store) {
      throw new AppError("dependency_unavailable", "Primeo Link n'est pas configuré côté API.", {
        userMessage: "Primeo Link n'est pas configuré sur le serveur.",
      });
    }
    return store;
  };

  const connectorAuth: onRequestAsyncHookHandler = async (request) => {
    const activeStore = requireStore();
    const header = request.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) {
      throw new AppError("unauthorized", "Jeton connecteur manquant.", {
        userMessage: "Jeton du connecteur requis.",
      });
    }
    const identity = await activeStore.authenticateConnector(token);
    if (!identity) {
      throw new AppError("unauthorized", "Jeton connecteur invalide.", {
        userMessage: "Jeton du connecteur invalide.",
      });
    }
    identities.set(request, identity);
  };

  const identityOf = (request: FastifyRequest): ConnectorIdentity => {
    const identity = identities.get(request);
    if (!identity) {
      throw new AppError("unauthorized", "Connecteur non authentifié.");
    }
    return identity;
  };

  const errors = () => errorResponses(400, 401, 403, 404, 503);
  const bodyErrors = () => errorResponses(400, 401, 403, 503);

  app.post(
    "/connector/heartbeat",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Battement de cœur du connecteur Primeo Link",
        description:
          "Authentification : en-tête Authorization: Bearer <jeton connecteur>. Met à jour la présence et renvoie les cadences conseillées.",
        body: connectorHeartbeatSchema,
        response: { 200: connectorHeartbeatResponseSchema, ...bodyErrors() },
      },
    },
    async (request) => {
      const identity = identityOf(request);
      const activeStore = requireStore();
      const { name } = await activeStore.heartbeat(identity.id, {
        version: request.body.version,
        metadata: request.body.metadata,
      });
      return {
        connectorId: identity.id,
        name,
        serverTime: new Date().toISOString(),
        heartbeatSeconds: HEARTBEAT_SECONDS,
        pollSeconds: POLL_SECONDS,
        syncSeconds: SYNC_SECONDS,
      };
    },
  );

  app.post(
    "/connector/commands/claim",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Récupérer un lot de commandes en attente (prompt, décision, permission…)",
        body: connectorClaimSchema,
        response: { 200: connectorClaimResponseSchema, ...bodyErrors() },
      },
    },
    async (request) => {
      const identity = identityOf(request);
      const commands = await requireStore().claimCommands(identity.id, request.body.limit);
      return { commands };
    },
  );

  app.post(
    "/connector/commands/:id/complete",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Clôturer une commande (succès ou erreur)",
        params: idParamsSchema,
        body: connectorCompleteSchema,
        response: { 200: opencodeOkSchema, ...errors() },
      },
    },
    async (request) => {
      const identity = identityOf(request);
      await requireStore().completeCommand(identity.id, request.params.id, {
        status: request.body.status,
        ...(request.body.result ? { result: request.body.result } : {}),
        ...(request.body.error ? { error: request.body.error } : {}),
      });
      return { ok: true as const };
    },
  );

  app.post(
    "/connector/agents/sync",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Synchroniser les 24 agents OpenCode et l'instantané de primeo-ai-team",
        body: connectorAgentsSyncSchema,
        response: { 200: syncAckSchema, ...bodyErrors() },
      },
    },
    async (request) => {
      const count = await requireStore().syncAgents({
        agents: request.body.agents,
        snapshot: request.body.snapshot,
      });
      return { ok: true as const, count };
    },
  );

  app.post(
    "/connector/requests/sync",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Synchroniser les demandes de validation à traiter par le fondateur",
        body: connectorRequestsSyncSchema,
        response: { 200: syncAckSchema, ...bodyErrors() },
      },
    },
    async (request) => {
      const count = await requireStore().syncRequests(request.body.requests);
      return { ok: true as const, count };
    },
  );

  app.post(
    "/connector/permissions/sync",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Synchroniser les demandes de permission OpenCode en attente",
        body: connectorPermissionsSyncSchema,
        response: { 200: syncAckSchema, ...bodyErrors() },
      },
    },
    async (request) => {
      const count = await requireStore().syncPermissions(request.body.permissions);
      return { ok: true as const, count };
    },
  );

  app.get(
    "/connector/threads",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Lister les conversations reliées à une session OpenCode (reprise)",
        response: { 200: connectorThreadListSchema, ...errorResponses(401, 403, 503) },
      },
    },
    async () => ({ items: await requireStore().listBoundThreads() }),
  );

  app.post(
    "/connector/missions/watchdog",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Signaler les missions en cours sans activité réelle vérifiée",
        response: {
          200: z.object({ ok: z.literal(true), flagged: z.number().int().nonnegative() }),
          ...errorResponses(401, 403, 503),
        },
      },
    },
    async () => ({ ok: true as const, flagged: await requireStore().watchdogStalledMissions() }),
  );

  app.post(
    "/connector/messages",
    {
      onRequest: connectorAuth,
      schema: {
        tags,
        security,
        summary: "Remonter les messages d'une conversation (réponse en streaming ou finale)",
        body: connectorMessagesSchema,
        response: { 200: connectorMessagesResponseSchema, ...errors() },
      },
    },
    async (request) => {
      const ids = await requireStore().syncMessages({
        threadId: request.body.threadId,
        sessionId: request.body.sessionId ?? null,
        messages: request.body.messages,
      });
      return { ok: true as const, ids };
    },
  );
};
