import type { AgentStore } from "@primeo/integrations/supabase";
import {
  AppError,
  agentActivityListSchema,
  agentActivityQuerySchema,
  agentConversationListSchema,
  agentCreateSchema,
  agentMissionListSchema,
  agentSchema,
  agentSummaryListSchema,
  agentToolGrantSchema,
  agentToolListSchema,
  agentToolSchema,
  agentUpdateSchema,
  capabilityListSchema,
  departmentListSchema,
  idParamsSchema,
  objectiveCreateSchema,
  objectiveListSchema,
  objectiveSchema,
  objectiveUpdateSchema,
  type PermissionCode,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type AgentStoreFactory = (accessToken: string, userId: string) => AgentStore;

const objectiveParamsSchema = z.object({ id: z.uuid(), objectiveId: z.uuid() });
const toolParamsSchema = z.object({ id: z.uuid(), permissionId: z.uuid() });

/**
 * Agents IA : identité, instructions, objectifs, outils autorisés et activité.
 * Lecture : `agents.read` ; écriture : `agents.manage`. La base applique les mêmes règles (RLS).
 */
export const registerAgentRoutes: ApiModule<{ createStore: AgentStoreFactory }> = (
  app,
  { requireUser, requirePermission },
  { createStore },
) => {
  const security = [{ bearerAuth: [] }];
  const storeOf = (user: { accessToken: string; id: string }) =>
    createStore(user.accessToken, user.id);
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const notFound = () =>
    new AppError("not_found", "Agent introuvable.", { userMessage: "Cet agent est introuvable." });
  /** Vérifie que l'agent existe (et est visible) avant d'agir sur ses sous-ressources. */
  const ensureAgent = async (store: AgentStore, id: string) => {
    if (!(await store.get(id))) throw notFound();
  };
  const tags = ["Agents IA"];

  app.get(
    "/agents",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Lister les agents",
        description:
          "Chaque agent est accompagné de ses indicateurs clés (missions, coût du mois, mémoire).",
        security,
        response: { 200: agentSummaryListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).list() }),
  );

  app.get(
    "/agents/capabilities",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Outils disponibles",
        description: "Catalogue des capacités qu'un agent peut se voir autoriser.",
        security,
        response: { 200: capabilityListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listCapabilities() }),
  );

  app.get(
    "/agents/departments",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Directions",
        security,
        response: { 200: departmentListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listDepartments() }),
  );

  app.post(
    "/agents",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Créer un agent",
        description:
          "Crée l'agent avec ses objectifs initiaux et ses outils. Si une étape échoue, rien ne subsiste.",
        security,
        body: agentCreateSchema,
        response: { 201: agentSchema, ...privateErrorResponses(400, 409) },
      },
    },
    async (request, reply) => {
      const agent = await storeOf(request.currentUser!).create(request.body);
      return reply.code(201).send(agent);
    },
  );

  app.get(
    "/agents/:id",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Détail d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: agentSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const agent = await storeOf(request.currentUser!).get(request.params.id);
      if (!agent) throw notFound();
      return agent;
    },
  );

  app.patch(
    "/agents/:id",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Modifier un agent",
        description:
          "Toute modification des instructions, de la personnalité, du modèle ou de l'autonomie incrémente `configVersion`. Un agent retiré ne peut pas être réactivé.",
        security,
        params: idParamsSchema,
        body: agentUpdateSchema,
        response: { 200: agentSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => {
      const agent = await storeOf(request.currentUser!).update(request.params.id, request.body);
      if (!agent) throw notFound();
      return agent;
    },
  );

  app.delete(
    "/agents/:id",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Supprimer un agent",
        description:
          "Réservé aux brouillons et aux agents retirés. Un agent qui a travaillé se retire (statut `retired`) : son historique reste intact.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404, 409) },
      },
    },
    async (request, reply) => {
      const store = storeOf(request.currentUser!);
      if (!(await store.remove(request.params.id))) {
        if (await store.get(request.params.id)) {
          throw new AppError("conflict", "Agent non supprimable dans son état actuel.", {
            userMessage:
              "Seuls un brouillon ou un agent retiré peuvent être supprimés. Retirez d'abord cet agent.",
          });
        }
        throw notFound();
      }
      return reply.code(204).send(null);
    },
  );

  // --- Objectifs ------------------------------------------------------------------------------
  app.get(
    "/agents/:id/objectives",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Objectifs d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: objectiveListSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return { items: await store.listObjectives(request.params.id) };
    },
  );

  app.post(
    "/agents/:id/objectives",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Ajouter un objectif",
        security,
        params: idParamsSchema,
        body: objectiveCreateSchema,
        response: { 201: objectiveSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return reply.code(201).send(await store.addObjective(request.params.id, request.body));
    },
  );

  app.patch(
    "/agents/:id/objectives/:objectiveId",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Modifier un objectif",
        security,
        params: objectiveParamsSchema,
        body: objectiveUpdateSchema,
        response: { 200: objectiveSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const objective = await storeOf(request.currentUser!).updateObjective(
        request.params.id,
        request.params.objectiveId,
        request.body,
      );
      if (!objective) {
        throw new AppError("not_found", "Objectif introuvable.", {
          userMessage: "Cet objectif est introuvable.",
        });
      }
      return objective;
    },
  );

  app.delete(
    "/agents/:id/objectives/:objectiveId",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Supprimer un objectif",
        security,
        params: objectiveParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404) },
      },
    },
    async (request, reply) => {
      const removed = await storeOf(request.currentUser!).removeObjective(
        request.params.id,
        request.params.objectiveId,
      );
      if (!removed) {
        throw new AppError("not_found", "Objectif introuvable.", {
          userMessage: "Cet objectif est introuvable.",
        });
      }
      return reply.code(204).send(null);
    },
  );

  // --- Outils autorisés -----------------------------------------------------------------------
  app.get(
    "/agents/:id/tools",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Outils autorisés d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: agentToolListSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return { items: await store.listTools(request.params.id) };
    },
  );

  app.post(
    "/agents/:id/tools",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Autoriser un outil",
        description:
          "Le niveau d'autorisation par défaut est celui de la capacité. Autoriser deux fois le même outil est refusé (409).",
        security,
        params: idParamsSchema,
        body: agentToolGrantSchema,
        response: { 201: agentToolSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return reply.code(201).send(await store.grantTool(request.params.id, request.body));
    },
  );

  app.delete(
    "/agents/:id/tools/:permissionId",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Révoquer un outil",
        description:
          "La permission est révoquée, pas effacée : l'historique des droits est conservé.",
        security,
        params: toolParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404) },
      },
    },
    async (request, reply) => {
      const revoked = await storeOf(request.currentUser!).revokeTool(
        request.params.id,
        request.params.permissionId,
      );
      if (!revoked) {
        throw new AppError("not_found", "Autorisation introuvable.", {
          userMessage: "Cette autorisation est introuvable ou déjà révoquée.",
        });
      }
      return reply.code(204).send(null);
    },
  );

  // --- Activité (missions, conversations, journal) --------------------------------------------
  app.get(
    "/agents/:id/missions",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Missions d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: agentMissionListSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return { items: await store.listMissions(request.params.id) };
    },
  );

  app.get(
    "/agents/:id/conversations",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Conversations récentes d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: agentConversationListSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return { items: await store.listConversations(request.params.id) };
    },
  );

  app.get(
    "/agents/:id/activity",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Historique d'activité d'un agent",
        security,
        params: idParamsSchema,
        querystring: agentActivityQuerySchema,
        response: { 200: agentActivityListSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await ensureAgent(store, request.params.id);
      return { items: await store.listActivity(request.params.id, request.query.limit) };
    },
  );
};
