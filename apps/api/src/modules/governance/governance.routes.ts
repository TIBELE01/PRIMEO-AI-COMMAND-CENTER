import { HashingEmbedder, toVectorLiteral } from "@primeo/ai-engine";
import type { ToolRegistry } from "@primeo/agent-system";
import type {
  AgentMemoryStore,
  AgentRuntimeStore,
  GovernanceStore,
  JobStore,
} from "@primeo/integrations/supabase";
import {
  aiCostsOverviewSchema,
  aiCostsQuerySchema,
  aiPriceWriteSchema,
  AppError,
  approvalDecisionResultSchema,
  approvalDecisionSchema,
  approvalPolicyWriteSchema,
  approvalRulesSchema,
  auditExportRecordSchema,
  auditIntegritySchema,
  auditListSchema,
  auditQuerySchema,
  approvalListQuerySchema,
  approvalListSchema,
  idParamsSchema,
  knowledgeSearchQuerySchema,
  knowledgeSearchSchema,
  knowledgeStatsSchema,
  missionCoordinationSchema,
  toolExecutionListQuerySchema,
  toolLimitWriteSchema,
  toolLogSchema,
  toolSimulationInputSchema,
  toolSimulationResultSchema,
  type PermissionCode,
} from "@primeo/shared";
import { createRuntimeExtensions } from "@primeo/agent-system";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type GovernanceStoreFactory = (accessToken: string) => GovernanceStore;
export type RuntimeStoreFactory = (accessToken: string) => AgentRuntimeStore;
export type JobStoreFactory = (accessToken: string) => JobStore;
export type MemoryStoreFactory = (accessToken: string) => AgentMemoryStore;

const capabilityParamsSchema = z.object({ capability: z.string().min(2).max(80) });
const okSchema = z.object({ ok: z.literal(true) }).meta({ id: "GovernanceOk" });
const reindexResultSchema = z.object({ jobId: z.uuid() }).meta({ id: "KnowledgeReindexResult" });

/**
 * Gouvernance des agents : validations et escalades (P57), journal et simulation des outils (P56),
 * mémoire longue durée (P58), coordination d'une mission (P59), coûts et budget d'IA (P60).
 * Les règles sont appliquées par la base (fonctions SECURITY DEFINER) ; ici : droits et formats.
 */
export const registerGovernanceRoutes: ApiModule<{
  createStore: GovernanceStoreFactory;
  createRuntimeStore: RuntimeStoreFactory;
  createJobStore: JobStoreFactory;
  createMemoryStore: MemoryStoreFactory;
  registry: ToolRegistry;
}> = (
  app,
  { requireUser, requirePermission },
  { createStore, createRuntimeStore, createJobStore, createMemoryStore, registry },
) => {
  const security = [{ bearerAuth: [] }];
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const embedder = new HashingEmbedder();

  // ------------------------------------------------------------------ Validations et escalades
  app.get(
    "/approvals",
    {
      onRequest: guard("approvals.read"),
      schema: {
        tags: ["Validations"],
        summary: "Demandes de validation et escalades",
        description:
          "Demandes d'action soumises par les agents et escalades (blocages). Les demandes en attente d'abord par défaut.",
        security,
        querystring: approvalListQuerySchema,
        response: { 200: approvalListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => createStore(request.currentUser!.accessToken).listApprovals(request.query),
  );

  app.post(
    "/approvals/:id/decision",
    {
      onRequest: guard("approvals.decide"),
      schema: {
        tags: ["Validations"],
        summary: "Trancher une demande",
        description:
          "Approuver, refuser ou demander des modifications. Pour une escalade, la réponse est obligatoire : elle est transmise à l'agent et la mission bloquée reprend.",
        security,
        params: idParamsSchema,
        body: approvalDecisionSchema,
        response: {
          200: approvalDecisionResultSchema,
          ...privateErrorResponses(400, 403, 404, 409),
        },
      },
    },
    async (request) =>
      createStore(request.currentUser!.accessToken).decideApproval(request.params.id, request.body),
  );

  app.get(
    "/approval-rules",
    {
      onRequest: guard("approvals.read"),
      schema: {
        tags: ["Validations"],
        summary: "Niveaux de permission et règles de validation",
        description:
          "Les trois niveaux (autonome, validation du PDG, décision humaine), les règles de validation par capacité (double validation, approbateur désigné) et les approbateurs possibles.",
        security,
        response: { 200: approvalRulesSchema, ...privateErrorResponses() },
      },
    },
    async (request) => createStore(request.currentUser!.accessToken).approvalRules(),
  );

  app.put(
    "/approval-rules/:capability",
    {
      onRequest: guard("approvals.configure"),
      schema: {
        tags: ["Validations"],
        summary: "Définir la règle de validation d'une capacité",
        description:
          "Nombre de validations distinctes exigées (1 à 3) et, au besoin, personne désignée dont l'accord est indispensable. Figée sur chaque demande à sa création.",
        security,
        params: capabilityParamsSchema,
        body: approvalPolicyWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403, 404) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).saveApprovalPolicy(
        request.params.capability,
        request.body,
      );
      return { ok: true as const };
    },
  );

  app.delete(
    "/approval-rules/:capability",
    {
      onRequest: guard("approvals.configure"),
      schema: {
        tags: ["Validations"],
        summary: "Supprimer la règle de validation d'une capacité",
        description: "Retour au comportement par défaut : une validation, par tout approbateur.",
        security,
        params: capabilityParamsSchema,
        response: { 200: okSchema, ...privateErrorResponses(403, 404) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).deleteApprovalPolicy(
        request.params.capability,
      );
      return { ok: true as const };
    },
  );

  // ------------------------------------------------------------------ Audit de sécurité (P65)
  app.get(
    "/audit/events",
    {
      onRequest: guard("audit.read"),
      schema: {
        tags: ["Audit de sécurité"],
        summary: "Actions sensibles",
        description:
          "Journal d'audit : horodatage, agent, nature de l'action, validation ou refus, justification. Filtres stricts (période, agent, action, issue, décision, niveau, mission, demande). Du plus récent au plus ancien ; en lecture seule : le journal est immuable.",
        security,
        querystring: auditQuerySchema,
        response: { 200: auditListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => createStore(request.currentUser!.accessToken).auditEvents(request.query),
  );

  app.get(
    "/audit/integrity",
    {
      onRequest: guard("audit.read"),
      schema: {
        tags: ["Audit de sécurité"],
        summary: "Vérifier l'intégrité du journal",
        description:
          "Recalcule la chaîne d'empreintes SHA-256 du journal d'activité : toute modification ou suppression d'une ligne est détectée.",
        security,
        response: { 200: auditIntegritySchema, ...privateErrorResponses() },
      },
    },
    async (request) => createStore(request.currentUser!.accessToken).auditIntegrity(),
  );

  app.post(
    "/audit/exports",
    {
      onRequest: guard("audit.export"),
      schema: {
        tags: ["Audit de sécurité"],
        summary: "Tracer un export du journal",
        description:
          "À appeler quand un export a été produit : écrit au journal qui l'a demandé, avec quels filtres, combien de lignes et l'empreinte SHA-256 du fichier remis.",
        security,
        body: auditExportRecordSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).recordAuditExport(request.body);
      return { ok: true as const };
    },
  );

  // ------------------------------------------------------------------ Outils
  app.get(
    "/tool-log",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags: ["Outils des agents"],
        summary: "Journal d'exécution des outils et limites",
        description:
          "Chaque appel d'outil (réel ou simulé) avec son issue, et les limites de fréquence par capacité.",
        security,
        querystring: toolExecutionListQuerySchema,
        response: { 200: toolLogSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const store = createStore(request.currentUser!.accessToken);
      return store.toolLog(request.query);
    },
  );

  app.put(
    "/tool-limits/:capability",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags: ["Outils des agents"],
        summary: "Régler la limite d'un outil",
        description:
          "Limites de fréquence (par minute et par heure) et interrupteur d'une capacité.",
        security,
        params: capabilityParamsSchema,
        body: toolLimitWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403, 404) },
      },
    },
    async (request) => {
      if (!registry.list().some((tool) => tool.capability === request.params.capability)) {
        throw new AppError("not_found", "Capacité inconnue.", {
          userMessage: "Cet outil n'existe pas dans le registre.",
        });
      }
      await createStore(request.currentUser!.accessToken).saveToolLimit(
        request.params.capability,
        request.body,
      );
      return { ok: true as const };
    },
  );

  app.post(
    "/tool-simulations",
    {
      onRequest: guard("agents.invoke"),
      schema: {
        tags: ["Outils des agents"],
        summary: "Simuler un appel d'outil (dry-run)",
        description:
          "Passe par le même mécanisme que l'exécution réelle (périmètre, arguments, limites, journal) mais ne modifie rien : retourne ce que l'action ferait.",
        security,
        body: toolSimulationInputSchema,
        response: { 200: toolSimulationResultSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const runtime = createRuntimeStore(user.accessToken);
      const memory = createMemoryStore(user.accessToken);
      const grants = await runtime.getGrants(request.body.agentId);
      const outcome = await registry.execute(
        {
          id: "simulation",
          name: request.body.tool,
          arguments: request.body.arguments,
          rawArguments: JSON.stringify(request.body.arguments),
        },
        grants,
        {
          journal: runtime.toolJournal(),
          agentId: request.body.agentId,
          missionId: null,
          conversationId: null,
          dryRun: true,
          services: {
            ...createRuntimeExtensions(runtime).services,
            queryDataset: (query) => runtime.queryDataset(query),
            readFileText: (fileId, max) => runtime.readFileText(fileId, max),
            createMission: (input) => runtime.createMission(input),
            requestApproval: (input) => runtime.requestApproval(input),
            saveMemory: async (agentId, input) => ({ id: (await memory.add(agentId, input)).id }),
          },
        },
      );
      return {
        status: outcome.status,
        tool: outcome.tool,
        message: outcome.status === "ok" ? "Lecture sans effet." : outcome.message,
        effects: outcome.status === "simulated" ? outcome.report.effects : [],
        warnings: outcome.status === "simulated" ? (outcome.report.warnings ?? []) : [],
      };
    },
  );

  // ------------------------------------------------------------------ Mémoire longue durée
  app.get(
    "/knowledge/search",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags: ["Mémoire longue durée"],
        summary: "Recherche dans la mémoire longue durée",
        description:
          "Recherche hybride (similarité vectorielle + plein texte français) dans les conversations, missions, décisions, documents et mémoires indexés. `agentId` : se limite à ce que cet agent peut voir.",
        security,
        querystring: knowledgeSearchQuerySchema,
        response: { 200: knowledgeSearchSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => ({
      items: await createRuntimeStore(request.currentUser!.accessToken).searchKnowledge({
        agentId: request.query.agentId ?? null,
        query: request.query.q,
        limit: request.query.limit,
        embedding: toVectorLiteral(embedder.embed(request.query.q)),
      }),
    }),
  );

  app.get(
    "/knowledge/stats",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags: ["Mémoire longue durée"],
        summary: "État de l'index de la mémoire longue durée",
        security,
        response: { 200: knowledgeStatsSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const stats = await createStore(request.currentUser!.accessToken).knowledgeStats();
      return { ...stats, embedder: embedder.name };
    },
  );

  app.post(
    "/knowledge/reindex",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags: ["Mémoire longue durée"],
        summary: "Lancer l'indexation maintenant",
        description:
          "Met un traitement d'indexation en file (il s'exécute aussi seul toutes les 15 minutes).",
        security,
        response: { 202: reindexResultSchema, ...privateErrorResponses(403) },
      },
    },
    async (request, reply) => {
      const jobId = await createJobStore(request.currentUser!.accessToken).enqueue({
        kind: "knowledge_index",
        title: "Indexation de la mémoire longue durée (manuelle)",
        priority: 5,
        payload: {},
      });
      return reply.code(202).send({ jobId });
    },
  );

  // ------------------------------------------------------------------ Coordination
  app.get(
    "/missions/:id/coordination",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags: ["Missions"],
        summary: "Coordination multi-agents d'une mission",
        description:
          "Équipe (coordinateur et contributeurs), limites d'échange et journal des échanges structurés entre agents.",
        security,
        params: idParamsSchema,
        response: { 200: missionCoordinationSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) =>
      createStore(request.currentUser!.accessToken).missionCoordination(request.params.id),
  );

  // ------------------------------------------------------------------ Coûts IA
  app.get(
    "/costs",
    {
      onRequest: guard("costs.read"),
      schema: {
        tags: ["Coûts IA"],
        summary: "Consommation et budget d'IA",
        description:
          "Appels, jetons et coût estimé par jour, modèle, agent, usage et mission ; budget du mois et projection. Les coûts sont des ESTIMATIONS calculées avec la table de tarifs.",
        security,
        querystring: aiCostsQuerySchema,
        response: { 200: aiCostsOverviewSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) =>
      createStore(request.currentUser!.accessToken).costsOverview(request.query.days),
  );

  app.put(
    "/costs/prices",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags: ["Coûts IA"],
        summary: "Enregistrer le tarif d'un modèle",
        description:
          "Tarif en dollars par million de jetons. Les nouveaux appels sont valorisés avec ce tarif.",
        security,
        body: aiPriceWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).savePrice(request.body);
      return { ok: true as const };
    },
  );
};
