import type { AIEngine } from "@primeo/ai-engine";
import {
  buildMemoryContext,
  compactMemory,
  createAiSummarizer,
  estimateTokens,
  resolveAgentModel,
} from "@primeo/agent-system";
import type {
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
} from "@primeo/integrations/supabase";
import {
  AppError,
  compactionReportSchema,
  compactionRequestSchema,
  idParamsSchema,
  memoryContextQuerySchema,
  memoryContextSchema,
  memoryCreateSchema,
  memoryEntrySchema,
  memoryListQuerySchema,
  memoryListSchema,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";
import type { AgentStoreFactory } from "./agents.routes";

export type MemoryStoreFactory = (accessToken: string) => AgentMemoryStore;
const memoryParamsSchema = z.object({ id: z.uuid(), memoryId: z.uuid() });

/**
 * Mémoire opérationnelle : consultation, saisie manuelle, aperçu du contexte réellement envoyé au
 * modèle, et compaction (résumé périodique). Voir docs/architecture/agent-memory.md.
 */
export const registerAgentMemoryRoutes: ApiModule<{
  createStore: AgentStoreFactory;
  createMemoryStore: MemoryStoreFactory;
  createRuntimeStore: (accessToken: string) => AgentRuntimeStore;
  engine: AIEngine;
}> = (
  app,
  { requireUser, requirePermission },
  { createStore, createMemoryStore, createRuntimeStore, engine },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Agents IA"];
  const agentOf = async (store: AgentStore, id: string) => {
    const agent = await store.get(id);
    if (!agent) {
      throw new AppError("not_found", "Agent introuvable.", {
        userMessage: "Cet agent est introuvable.",
      });
    }
    return agent;
  };
  const read = [requireUser, requirePermission("agents.read")];
  const manage = [requireUser, requirePermission("agents.manage")];

  app.get(
    "/agents/:id/memory",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Mémoire d'un agent",
        description:
          "`view=live` (défaut) : le contexte vivant ; `archived` : les entrées déjà résumées ; `all` : tout. Les statistiques décrivent toujours le contexte vivant.",
        security,
        params: idParamsSchema,
        querystring: memoryListQuerySchema,
        response: { 200: memoryListSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      await agentOf(createStore(user.accessToken, user.id), request.params.id);
      const memory = createMemoryStore(user.accessToken);
      const [items, stats] = await Promise.all([
        memory.list(request.params.id, request.query),
        memory.stats(request.params.id),
      ]);
      return { items, stats };
    },
  );

  app.post(
    "/agents/:id/memory",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Ajouter une entrée de mémoire",
        description:
          "Échange, mission, décision ou apprentissage. Importance 5 = épinglé : jamais résumé, toujours privilégié dans le contexte.",
        security,
        params: idParamsSchema,
        body: memoryCreateSchema,
        response: { 201: memoryEntrySchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const user = request.currentUser!;
      await agentOf(createStore(user.accessToken, user.id), request.params.id);
      const entry = await createMemoryStore(user.accessToken).add(request.params.id, request.body);
      return reply.code(201).send(entry);
    },
  );

  app.delete(
    "/agents/:id/memory/:memoryId",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Supprimer une entrée de mémoire",
        description:
          "Supprimer un résumé ramène les entrées qu'il avait absorbées dans le contexte vivant.",
        security,
        params: memoryParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404) },
      },
    },
    async (request, reply) => {
      const removed = await createMemoryStore(request.currentUser!.accessToken).remove(
        request.params.id,
        request.params.memoryId,
      );
      if (!removed) {
        throw new AppError("not_found", "Entrée introuvable.", {
          userMessage: "Cette entrée de mémoire est introuvable.",
        });
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/agents/:id/memory/context",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Aperçu du contexte envoyé au modèle",
        description:
          "Le bloc de mémoire exactement tel qu'il serait ajouté au prompt, dans la limite du budget de jetons.",
        security,
        params: idParamsSchema,
        querystring: memoryContextQuerySchema,
        response: { 200: memoryContextSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      await agentOf(createStore(user.accessToken, user.id), request.params.id);
      const live = await createMemoryStore(user.accessToken).listLive(request.params.id);
      const context = buildMemoryContext(live, {
        ...(request.query.budget ? { budgetTokens: request.query.budget } : {}),
      });
      return {
        text: context.text,
        tokens: context.tokens || estimateTokens(""),
        budget: context.budget,
        included: context.included.length,
        omitted: context.omitted,
      };
    },
  );

  app.post(
    "/agents/:id/memory/compact",
    {
      onRequest: manage,
      schema: {
        tags,
        summary: "Résumer la mémoire (compaction)",
        description:
          "Résume les entrées les plus anciennes quand les seuils sont atteints (ou avec `force`). Utilise le modèle de l'agent : répond 503 si aucune clé de fournisseur d'IA n'est configurée.",
        security,
        params: idParamsSchema,
        body: compactionRequestSchema,
        response: { 200: compactionReportSchema, ...privateErrorResponses(400, 404, 503) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const agent = await agentOf(createStore(user.accessToken, user.id), request.params.id);
      const resolved = resolveAgentModel(engine, agent);
      // Le modèle de l'agent d'abord ; à défaut, n'importe quel fournisseur configuré.
      const available = engine.providerIds;
      if (available.length === 0) {
        throw new AppError("dependency_unavailable", "Aucun fournisseur d'IA configuré.", {
          userMessage:
            "Le résumé de la mémoire nécessite une clé de fournisseur d'IA (Anthropic, OpenAI ou DeepSeek). Ajoutez-la dans la configuration du serveur.",
        });
      }
      const chosen = resolved?.model;
      if (!chosen) {
        throw new AppError(
          "dependency_unavailable",
          `Fournisseur ${agent.modelProvider} non configuré.`,
          {
            userMessage: `Le fournisseur « ${agent.modelProvider} » de cet agent n'est pas configuré sur le serveur.`,
          },
        );
      }
      return compactMemory({
        store: createMemoryStore(user.accessToken),
        summarizer: createAiSummarizer(engine, chosen, {
          // Le résumé coûte des jetons : il est compté dans la consommation d'IA (P60).
          onUsage: (usage) =>
            createRuntimeStore(user.accessToken).recordUsage({
              agentId: agent.id,
              missionId: null,
              operation: "memory_summary",
              succeeded: true,
              ...usage,
            }),
        }),
        agentId: agent.id,
        agentName: agent.displayName,
        force: request.body.force,
      });
    },
  );
};
