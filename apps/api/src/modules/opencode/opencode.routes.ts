import type { OpenCodeStore } from "@primeo/integrations/supabase";
import {
  idParamsSchema,
  opencodeAgentListSchema,
  opencodeConnectorCreatedSchema,
  opencodeConnectorCreateSchema,
  opencodeMessageCreatedSchema,
  opencodeMessageCreateSchema,
  opencodeOkSchema,
  opencodeOverviewSchema,
  opencodePermissionDecisionSchema,
  opencodePermissionListSchema,
  opencodeThreadCreatedSchema,
  opencodeThreadCreateSchema,
  opencodeThreadDetailSchema,
  opencodeThreadListSchema,
  teamRequestDecisionResultSchema,
  teamRequestDecisionSchema,
  teamRequestListSchema,
  AppError,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export interface OpenCodeRoutesDependencies {
  /** `null` quand la clé de service Supabase est absente : Primeo Link est alors indisponible. */
  store: OpenCodeStore | null;
}

const requestParamsSchema = z.object({
  id: z.string().trim().min(1).max(200),
});

/**
 * Équipe IA (Primeo Link) : les 24 agents OpenCode, la conversation directe du fondateur avec
 * chacun (DG IA en interlocuteur principal), les validations de primeo-ai-team et les demandes de
 * permission des outils. L'API ne parle jamais à OpenCode : elle dépose des commandes que le
 * connecteur Termux vient récupérer en HTTPS sortant.
 */
export const registerOpenCodeRoutes: ApiModule<OpenCodeRoutesDependencies> = (
  app,
  { requireUser, requirePermission },
  { store },
) => {
  const tags = ["Équipe IA"];
  const security = [{ bearerAuth: [] }];
  const read = [requireUser, requirePermission("opencode.read")];
  const manage = [requireUser, requirePermission("opencode.manage")];
  const requireStore = (): OpenCodeStore => {
    if (!store) {
      throw new AppError(
        "dependency_unavailable",
        "Primeo Link n'est pas configuré : SUPABASE_SECRET_KEY manquante côté API.",
        {
          userMessage:
            "Primeo Link n'est pas encore configuré sur le serveur (clé de service Supabase manquante).",
        },
      );
    }
    return store;
  };

  app.get(
    "/opencode/overview",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Vue d'ensemble de l'équipe OpenCode et de Primeo Link",
        description:
          "État du connecteur Termux, nombre d'agents, validations en attente et instantané de primeo-ai-team (missions, rapports, journal).",
        security,
        response: { 200: opencodeOverviewSchema, ...privateErrorResponses(503) },
      },
    },
    async () => requireStore().overview(),
  );

  app.get(
    "/opencode/agents",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Lister les agents OpenCode synchronisés (24 agents)",
        description:
          "DG IA, 7 directions et 16 agents opérationnels, synchronisés par Primeo Link.",
        security,
        response: { 200: opencodeAgentListSchema, ...privateErrorResponses(503) },
      },
    },
    async () => ({ items: await requireStore().listAgents() }),
  );

  app.get(
    "/opencode/threads",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Lister les conversations directes avec les agents",
        security,
        response: { 200: opencodeThreadListSchema, ...privateErrorResponses(503) },
      },
    },
    async () => ({ items: await requireStore().listThreads() }),
  );

  app.post(
    "/opencode/threads",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Ouvrir (ou retrouver) la conversation directe avec un agent",
        security,
        body: opencodeThreadCreateSchema,
        response: { 200: opencodeThreadCreatedSchema, ...privateErrorResponses(400, 404, 503) },
      },
    },
    async (request) => ({ thread: await requireStore().ensureThread(request.body.agentId) }),
  );

  app.get(
    "/opencode/threads/:id",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Détail d'une conversation : messages et permissions en attente",
        security,
        params: idParamsSchema,
        response: { 200: opencodeThreadDetailSchema, ...privateErrorResponses(404, 503) },
      },
    },
    async (request) => requireStore().threadDetail(request.params.id),
  );

  app.post(
    "/opencode/threads/:id/messages",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Envoyer un message à un agent (file de commandes Primeo Link)",
        security,
        params: idParamsSchema,
        body: opencodeMessageCreateSchema,
        response: { 200: opencodeMessageCreatedSchema, ...privateErrorResponses(400, 404, 503) },
      },
    },
    async (request) => requireStore().sendMessage(request.params.id, request.body.content),
  );

  app.post(
    "/opencode/threads/:id/interrupt",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Interrompre l'exécution en cours d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: opencodeOkSchema, ...privateErrorResponses(404, 503) },
      },
    },
    async (request) => {
      await requireStore().interruptThread(request.params.id);
      return { ok: true as const };
    },
  );

  app.get(
    "/opencode/permissions",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Demandes de permission des outils OpenCode",
        security,
        response: { 200: opencodePermissionListSchema, ...privateErrorResponses(503) },
      },
    },
    async () => ({ items: await requireStore().listPermissions() }),
  );

  app.post(
    "/opencode/permissions/:id/decision",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Répondre à une demande de permission (once ou reject uniquement)",
        description:
          "La réponse « always » est volontairement interdite : chaque outil reste gouverné.",
        security,
        params: idParamsSchema,
        body: opencodePermissionDecisionSchema,
        response: { 200: opencodeOkSchema, ...privateErrorResponses(400, 404, 409, 503) },
      },
    },
    async (request) => {
      await requireStore().decidePermission(
        request.params.id,
        request.body.decision,
        request.body.message,
      );
      return { ok: true as const };
    },
  );

  app.get(
    "/opencode/requests",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Demandes de validation de primeo-ai-team (demandes et tâches fondateur)",
        security,
        response: { 200: teamRequestListSchema, ...privateErrorResponses(503) },
      },
    },
    async () => ({ items: await requireStore().listRequests() }),
  );

  app.post(
    "/opencode/requests/:id/decision",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Décider d'une demande de validation (trace Markdown partagée)",
        description:
          "La décision est écrite par Primeo Link dans workspace/90-partage/decisions/ uniquement, jamais en JSON dans workspace/99-validations/decisions/.",
        security,
        params: requestParamsSchema,
        body: teamRequestDecisionSchema,
        response: {
          200: teamRequestDecisionResultSchema,
          ...privateErrorResponses(400, 404, 409, 503),
        },
      },
    },
    async (request) => {
      const result = await requireStore().decideRequest(
        request.params.id,
        request.body.decision,
        request.body.comment,
        request.currentUser?.id,
      );
      return { ok: true as const, decisionId: result.decisionId };
    },
  );

  app.post(
    "/opencode/sync",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Demander une synchronisation immédiate de Primeo Link",
        security,
        response: { 200: opencodeOkSchema, ...privateErrorResponses(503) },
      },
    },
    async () => {
      await requireStore().enqueueSync();
      return { ok: true as const };
    },
  );

  app.post(
    "/opencode/connectors",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Créer (ou réinitialiser) le jeton d'un connecteur Primeo Link",
        description:
          "Le jeton n'est affiché qu'une seule fois : il est stocké haché en base et sert au connecteur Termux à s'authentifier.",
        security,
        body: opencodeConnectorCreateSchema,
        response: { 200: opencodeConnectorCreatedSchema, ...privateErrorResponses(400, 503) },
      },
    },
    async (request) => requireStore().createConnector(request.body.name),
  );
};
