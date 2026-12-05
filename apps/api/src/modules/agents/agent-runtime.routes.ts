import type { AIEngine } from "@primeo/ai-engine";
import {
  bootstrapDirectors,
  buildSystemPrompt,
  instructionTemplates,
  invokeAgent,
  type ToolRegistry,
} from "@primeo/agent-system";
import type {
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
  AgentTemplateStore,
} from "@primeo/integrations/supabase";
import {
  activityPageSchema,
  activityQuerySchema,
  agentTemplateCreateSchema,
  agentTemplateListSchema,
  agentTemplateSchema,
  AppError,
  bootstrapReportSchema,
  conversationMessageListSchema,
  idParamsSchema,
  invokeRequestSchema,
  invokeResultSchema,
  promptDraftSchema,
  promptPreviewSchema,
  templateListQuerySchema,
  toolDescriptorListSchema,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";
import type { MemoryStoreFactory } from "./agent-memory.routes";
import type { AgentStoreFactory } from "./agents.routes";

export type RuntimeStoreFactory = (accessToken: string) => AgentRuntimeStore;
export type TemplateStoreFactory = (accessToken: string, userId: string) => AgentTemplateStore;

const messagesParamsSchema = z.object({ id: z.uuid(), conversationId: z.uuid() });

/**
 * Exécution des agents : invocation (moteur), registre d'outils, aperçu du prompt système,
 * bibliothèque de modèles, historique filtré et amorçage des directions.
 * Voir docs/architecture/agent-invocation.md.
 */
export const registerAgentRuntimeRoutes: ApiModule<{
  createStore: AgentStoreFactory;
  createMemoryStore: MemoryStoreFactory;
  createRuntimeStore: RuntimeStoreFactory;
  createTemplateStore: TemplateStoreFactory;
  engine: AIEngine;
  registry: ToolRegistry;
}> = (
  app,
  { requireUser, requirePermission },
  { createStore, createMemoryStore, createRuntimeStore, createTemplateStore, engine, registry },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Agents IA"];
  const read = [requireUser, requirePermission("agents.read")];
  const manage = [requireUser, requirePermission("agents.manage")];
  const invoke = [requireUser, requirePermission("agents.invoke")];
  const notFound = () =>
    new AppError("not_found", "Agent introuvable.", { userMessage: "Cet agent est introuvable." });
  const agentOf = async (store: AgentStore, id: string) => {
    const agent = await store.get(id);
    if (!agent) throw notFound();
    return agent;
  };
  const toolInfo = (slugs: string[]) =>
    registry
      .list()
      .filter((tool) => slugs.includes(tool.capability))
      .map((tool) => ({ name: tool.name, description: tool.description }));

  app.get(
    "/agents/tools",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Registre des outils des agents",
        description:
          "Chaque outil : nom, description, schéma d'entrée, contrat de sortie, effet (lecture/écriture) et capacité à accorder.",
        security,
        response: { 200: toolDescriptorListSchema, ...privateErrorResponses() },
      },
    },
    async () => ({ items: registry.describe() }),
  );

  app.get(
    "/agents/templates",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Bibliothèque de personnalités et d'instructions",
        description: "Modèles intégrés (non modifiables) puis modèles personnels du PDG.",
        security,
        querystring: templateListQuerySchema,
        response: { 200: agentTemplateListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const { kind } = request.query;
      const custom = await createTemplateStore(user.accessToken, user.id).list(kind);
      const builtin = instructionTemplates().filter((template) => !kind || template.kind === kind);
      return { items: [...builtin, ...custom] };
    },
  );

  app.post(
    "/agents/templates",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Enregistrer un modèle personnel",
        security,
        body: agentTemplateCreateSchema,
        response: { 201: agentTemplateSchema, ...privateErrorResponses(400) },
      },
    },
    async (request, reply) => {
      const user = request.currentUser!;
      const created = await createTemplateStore(user.accessToken, user.id).create(request.body);
      return reply.code(201).send(created);
    },
  );

  app.delete(
    "/agents/templates/:id",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Supprimer un modèle personnel",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const user = request.currentUser!;
      const removed = await createTemplateStore(user.accessToken, user.id).remove(
        request.params.id,
      );
      if (!removed) {
        throw new AppError("not_found", "Modèle introuvable.", {
          userMessage: "Ce modèle est introuvable (les modèles intégrés ne se suppriment pas).",
        });
      }
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/agents/prompt-preview",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Aperçu du prompt système (valeurs en cours d'édition)",
        description:
          "Assemble le prompt exactement comme le fait l'invocation, sans rien enregistrer. Les sections dynamiques (date, mission, mémoire) s'ajoutent à l'exécution.",
        security,
        body: promptDraftSchema,
        response: { 200: promptPreviewSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const draft = request.body;
      return buildSystemPrompt({
        displayName: draft.displayName,
        title: draft.title,
        departmentName: draft.departmentName,
        personality: draft.personality,
        systemInstructions: draft.systemInstructions,
        responsibilities: draft.responsibilities,
        autonomyLevel: draft.autonomyLevel,
        behavior: draft.behavior,
        tools: toolInfo(draft.toolSlugs),
      });
    },
  );

  app.get(
    "/agents/:id/prompt",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Prompt système actuel d'un agent",
        security,
        params: idParamsSchema,
        response: { 200: promptPreviewSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const store = createStore(user.accessToken, user.id);
      const agent = await agentOf(store, request.params.id);
      const tools = await store.listTools(agent.id);
      return buildSystemPrompt({
        displayName: agent.displayName,
        title: agent.title,
        departmentName: agent.departmentName,
        personality: agent.personality,
        systemInstructions: agent.systemInstructions,
        responsibilities: agent.responsibilities,
        autonomyLevel: agent.autonomyLevel,
        behavior: agent.behavior,
        tools: toolInfo(tools.map((tool) => tool.capability.slug)),
      });
    },
  );

  app.post(
    "/agents/:id/invoke",
    {
      onRequest: invoke,
      schema: {
        tags,
        summary: "Faire répondre un agent",
        description:
          "Construit le contexte (instructions, mémoire, mission, échanges précédents), appelle le modèle configuré, exécute les outils demandés, puis enregistre la réponse, la consommation d'IA et chaque action au journal d'activité.",
        security,
        params: idParamsSchema,
        body: invokeRequestSchema,
        response: { 200: invokeResultSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const store = createStore(user.accessToken, user.id);
      const memory: AgentMemoryStore = createMemoryStore(user.accessToken);
      const runtime = createRuntimeStore(user.accessToken);
      return invokeAgent(
        {
          getAgent: (id) => store.get(id),
          getGrants: (agentId) => runtime.getGrants(agentId),
          listMemory: (agentId) => memory.listLive(agentId),
          runtime,
          engine,
          registry,
          services: {
            queryDataset: (query) => runtime.queryDataset(query),
            readFileText: (fileId, max) => runtime.readFileText(fileId, max),
            createMission: (input) => runtime.createMission(input),
            requestApproval: (input) => runtime.requestApproval(input),
            saveMemory: async (agentId, input) => {
              const entry = await memory.add(agentId, input);
              return { id: entry.id };
            },
          },
        },
        {
          agentId: request.params.id,
          message: request.body.message,
          conversationId: request.body.conversationId,
          missionId: request.body.missionId,
        },
        { signal: AbortSignal.timeout(120_000) },
      );
    },
  );

  app.get(
    "/agents/:id/conversations/:conversationId/messages",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Messages d'une conversation avec un agent",
        security,
        params: messagesParamsSchema,
        response: { 200: conversationMessageListSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      await agentOf(createStore(user.accessToken, user.id), request.params.id);
      const messages = await createRuntimeStore(user.accessToken).listMessages(
        request.params.conversationId,
        200,
      );
      return { items: messages };
    },
  );

  app.get(
    "/agents/:id/activity",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Historique d'activité d'un agent",
        description:
          "Messages envoyés, missions exécutées, outils appelés, décisions proposées. Filtres : type, statut (`outcome`), période (`from`/`to`) ; pagination par curseur (`before` = `nextBefore`).",
        security,
        params: idParamsSchema,
        querystring: activityQuerySchema,
        response: { 200: activityPageSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const store = createStore(user.accessToken, user.id);
      await agentOf(store, request.params.id);
      return store.listActivity(request.params.id, request.query);
    },
  );

  app.post(
    "/agents/bootstrap",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Amorcer les 7 directions et leurs directeurs IA",
        description:
          "Crée le directeur de chaque direction qui n'en a pas encore, avec personnalité, instructions, objectifs du trimestre et outils par défaut. Idempotent : ne touche jamais à un directeur existant.",
        security,
        response: { 200: bootstrapReportSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const store = createStore(user.accessToken, user.id);
      return bootstrapDirectors({
        departments: async () => store.listDepartments(),
        capabilities: async () =>
          (await store.listCapabilities()).map(({ id, slug }) => ({ id, slug })),
        agents: async () =>
          (await store.list()).map((agent) => ({
            departmentId: agent.departmentId,
            kind: agent.kind,
            status: agent.status,
          })),
        createAgent: (input) => store.create(input as Parameters<AgentStore["create"]>[0]),
      });
    },
  );
};
