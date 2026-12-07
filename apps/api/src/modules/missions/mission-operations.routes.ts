import { describeBlock, type OutputGuard } from "@primeo/agent-system";
import type { MissionOperationsStore } from "@primeo/integrations/supabase";
import {
  agentTaskListSchema,
  AppError,
  deliveryListQuerySchema,
  deliveryListSchema,
  idParamsSchema,
  missionAnalyticsQuerySchema,
  missionAnalyticsSchema,
  missionDeliverableReviewSchema,
  missionDeliverableSubmitSchema,
  missionIdResultSchema,
  missionScheduleEnabledSchema,
  missionScheduleInputSchema,
  missionScheduleListSchema,
  missionTreeSchema,
  orgChartSchema,
  missionTemplateFromMissionSchema,
  missionTemplateInputSchema,
  missionTemplateLaunchSchema,
  missionTemplateListSchema,
  missionTemplateSchema,
  missionThreadCommentCreateSchema,
  scheduleRunResultSchema,
  type PermissionCode,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type MissionOperationsStoreFactory = (accessToken: string) => MissionOperationsStore;

/**
 * Livraison des résultats, modèles, récurrence, fils de discussion et analytique des missions.
 * Lecture : `missions.read` ; écriture : `missions.manage` (la base applique les règles métier).
 */
export const registerMissionOperationsRoutes: ApiModule<{
  createStore: MissionOperationsStoreFactory;
  /** Contrôle des sorties (P69) appliqué aux livrables avant enregistrement. */
  createOutputGuard?: (accessToken: string) => OutputGuard;
}> = (app, { requireUser, requirePermission }, { createStore, createOutputGuard }) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Missions"];
  const storeOf = (user: { accessToken: string }) => createStore(user.accessToken);
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const templateOrThrow = async (store: MissionOperationsStore, id: string) => {
    const template = await store.getTemplate(id);
    if (!template)
      throw new AppError("not_found", "Modèle introuvable.", {
        userMessage: "Ce modèle est introuvable.",
      });
    return template;
  };

  // ------------------------------------------------------------------ Hiérarchie
  app.get(
    "/organization/chart",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Organigramme des agents",
        description:
          "Directeur Général, directeurs de département et sous-agents, avec disponibilité et charge. À plat : le client assemble l'arbre.",
        security,
        response: { 200: orgChartSchema, ...privateErrorResponses() },
      },
    },
    async (request) => storeOf(request.currentUser!).orgChart(),
  );

  app.get(
    "/agents/:id/tasks",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Tâches d'un agent",
        description:
          "Tâches en cours, historique et résultats remis par l'agent (les plus récentes d'abord).",
        security,
        params: idParamsSchema,
        querystring: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
        response: { 200: agentTaskListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) =>
      storeOf(request.currentUser!).agentTasks(request.params.id, request.query.limit),
  );

  app.get(
    "/missions/:id/tree",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Arborescence d'une mission",
        description:
          "La mission et toutes ses sous-missions (niveaux 1 à 3), avec statut, avancement et résultat remis.",
        security,
        params: idParamsSchema,
        response: { 200: missionTreeSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => storeOf(request.currentUser!).missionTree(request.params.id),
  );

  // ------------------------------------------------------------------ Livrables
  app.get(
    "/mission-deliveries",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Espace de validation des livrables",
        description:
          "Livrables remis par les directeurs, avec leur mission. Filtre : à examiner (défaut), examinés ou tous.",
        security,
        querystring: deliveryListQuerySchema,
        response: { 200: deliveryListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => storeOf(request.currentUser!).listDeliveries(request.query),
  );

  app.post(
    "/missions/:id/deliverables",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Remettre un livrable",
        description:
          "Enregistre un livrable (rapport, document, analyse ou plan d'action) d'une mission en cours et la soumet à validation. " +
          "Chaque remise crée une nouvelle version.",
        security,
        params: idParamsSchema,
        body: missionDeliverableSubmitSchema,
        response: { 201: missionIdResultSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const verdict = await createOutputGuard?.(request.currentUser!.accessToken).validate(
        { surface: "deliverable", subject: request.body.kind, text: request.body.content },
        { agentId: request.body.agentId ?? null, missionId: request.params.id },
      );
      if (verdict?.verdict === "block") {
        // Livrable suspect : refusé avant d'être enregistré ; le constat est au journal des sorties.
        throw new AppError("validation_error", "Livrable bloqué par le contrôle des sorties.", {
          userMessage: describeBlock(verdict),
        });
      }
      const id = await storeOf(request.currentUser!).submitDeliverable(
        request.params.id,
        request.body,
      );
      return reply.code(201).send({ id });
    },
  );

  app.post(
    "/mission-deliverables/:id/review",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Valider un livrable ou demander une reprise",
        description:
          "Approuver fait passer la mission à « Validée » ; demander une reprise (motif obligatoire) la remet « En cours ».",
        security,
        params: idParamsSchema,
        body: missionDeliverableReviewSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).reviewDeliverable(request.params.id, request.body);
      return reply.code(204).send(null);
    },
  );

  // ------------------------------------------------------------------ Modèles
  app.get(
    "/mission-templates",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Catalogue des modèles de mission",
        description: "Tous les modèles, triés par nom ; la direction de chacun est indiquée.",
        security,
        response: { 200: missionTemplateListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listTemplates() }),
  );

  app.post(
    "/mission-templates",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Créer un modèle de mission",
        security,
        body: missionTemplateInputSchema,
        response: { 201: missionTemplateSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const store = storeOf(request.currentUser!);
      const id = await store.saveTemplate(null, request.body);
      return reply.code(201).send(await templateOrThrow(store, id));
    },
  );

  app.get(
    "/mission-templates/:id",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Détail d'un modèle",
        security,
        params: idParamsSchema,
        response: { 200: missionTemplateSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => templateOrThrow(storeOf(request.currentUser!), request.params.id),
  );

  app.put(
    "/mission-templates/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Modifier un modèle",
        description: "Remplace le contenu du modèle ; les missions déjà créées ne changent pas.",
        security,
        params: idParamsSchema,
        body: missionTemplateInputSchema,
        response: { 200: missionTemplateSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await store.saveTemplate(request.params.id, request.body);
      return templateOrThrow(store, request.params.id);
    },
  );

  app.delete(
    "/mission-templates/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Supprimer un modèle",
        description:
          "Supprime aussi les récurrences qui l'utilisent ; les missions créées restent.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).deleteTemplate(request.params.id);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/mission-templates/:id/launch",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Lancer une mission depuis un modèle",
        description:
          "Crée la mission avec les paramètres du modèle ; elle est directement « Assignée » si le modèle désigne des directeurs actifs.",
        security,
        params: idParamsSchema,
        body: missionTemplateLaunchSchema,
        response: { 201: missionIdResultSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const id = await storeOf(request.currentUser!).launchTemplate(
        request.params.id,
        request.body.dueAt,
      );
      return reply.code(201).send({ id });
    },
  );

  app.post(
    "/missions/:id/template",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Enregistrer une mission comme modèle",
        description:
          "Copie le titre, la description, l'objectif, le livrable attendu, la priorité, le délai et les directeurs de la mission.",
        security,
        params: idParamsSchema,
        body: missionTemplateFromMissionSchema,
        response: { 201: missionTemplateSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const store = storeOf(request.currentUser!);
      const id = await store.templateFromMission(
        request.params.id,
        request.body.name,
        request.body.departmentId,
      );
      return reply.code(201).send(await templateOrThrow(store, id));
    },
  );

  // ------------------------------------------------------------------ Récurrence
  app.get(
    "/mission-schedules",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Missions récurrentes",
        security,
        response: { 200: missionScheduleListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listSchedules() }),
  );

  app.post(
    "/mission-schedules",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Créer une mission récurrente",
        description:
          "Quotidienne, hebdomadaire ou mensuelle, à partir d'un modèle ; chaque occurrence hérite des paramètres du modèle.",
        security,
        body: missionScheduleInputSchema,
        response: { 201: missionIdResultSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const id = await storeOf(request.currentUser!).saveSchedule(null, request.body);
      return reply.code(201).send({ id });
    },
  );

  app.put(
    "/mission-schedules/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Modifier une mission récurrente",
        security,
        params: idParamsSchema,
        body: missionScheduleInputSchema,
        response: { 200: missionIdResultSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const id = await storeOf(request.currentUser!).saveSchedule(request.params.id, request.body);
      return { id };
    },
  );

  app.put(
    "/mission-schedules/:id/enabled",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Suspendre ou reprendre une récurrence",
        security,
        params: idParamsSchema,
        body: missionScheduleEnabledSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).setScheduleEnabled(
        request.params.id,
        request.body.isEnabled,
      );
      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/mission-schedules/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Supprimer une récurrence",
        description: "Les missions déjà créées par la récurrence sont conservées.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).deleteSchedule(request.params.id);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/mission-schedules/run-due",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Créer les occurrences échues",
        description:
          "Rattrapage manuel : crée les missions des récurrences dont l'échéance est passée. La base le fait aussi toute seule (pg_cron, toutes les 5 minutes).",
        security,
        response: { 200: scheduleRunResultSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ created: await storeOf(request.currentUser!).runDueSchedules() }),
  );

  // ------------------------------------------------------------------ Fils de discussion
  app.post(
    "/missions/:id/thread-comments",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Poster dans le fil de discussion",
        description:
          "Commentaire racine, ou réponse à un commentaire (un seul niveau). Avec `agentId`, publie au nom d'un directeur assigné à la mission.",
        security,
        params: idParamsSchema,
        body: missionThreadCommentCreateSchema,
        response: { 201: missionIdResultSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const id = await storeOf(request.currentUser!).addComment(request.params.id, request.body);
      return reply.code(201).send({ id });
    },
  );

  app.delete(
    "/mission-comments/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Supprimer un commentaire",
        description: "Supprime aussi les réponses du commentaire.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).deleteComment(request.params.id);
      return reply.code(204).send(null);
    },
  );

  // ------------------------------------------------------------------ Analytique
  app.get(
    "/mission-analytics",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Analytique des missions",
        description:
          "Missions créées sur la période : par statut, par directeur, par période, taux de respect des échéances, " +
          "durée moyenne de traitement, retards et blocages. Alimente le tableau de bord exécutif.",
        security,
        querystring: missionAnalyticsQuerySchema,
        response: { 200: missionAnalyticsSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => storeOf(request.currentUser!).analytics(request.query),
  );
};
