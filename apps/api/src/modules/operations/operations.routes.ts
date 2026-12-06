import type { ToolRegistry } from "@primeo/agent-system";
import type { JobStore, ToolMatrixStore } from "@primeo/integrations/supabase";
import {
  agentRuntimeListSchema,
  AppError,
  consistencyReportSchema,
  idParamsSchema,
  jobDetailSchema,
  jobEnqueueSchema,
  jobListQuerySchema,
  jobListSchema,
  jobKindSchema,
  jobPolicyListSchema,
  jobPolicySchema,
  jobPolicyUpdateSchema,
  orchestrationRequestSchema,
  scheduledTaskInputSchema,
  scheduledTaskListSchema,
  toolConstraintsSchema,
  toolMatrixSchema,
  type PermissionCode,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type JobStoreFactory = (accessToken: string) => JobStore;
export type ToolMatrixStoreFactory = (accessToken: string, userId: string) => ToolMatrixStore;

const jobIdResultSchema = z.object({ id: z.uuid() }).meta({ id: "JobIdResult" });
const kindParamsSchema = z.object({ kind: jobKindSchema });
const enabledSchema = z.object({ enabled: z.boolean() }).meta({ id: "TaskEnabledWrite" });
const accessParamsSchema = z.object({
  agentId: z.uuid(),
  capability: z.string().min(2).max(80),
});
const accessBodySchema = z.object({ granted: z.boolean() }).meta({ id: "ToolAccessWrite" });
const constraintsBodySchema = toolConstraintsSchema.meta({ id: "ToolConstraintsWrite" });

/**
 * File de traitement, planificateur, surveillance des agents et périmètre d'outils.
 * Lecture : `jobs.read` ; gestion : `jobs.manage` ; périmètre d'outils : `agents.read` / `agents.manage`.
 * Les règles métier sont appliquées par la base (fonctions SECURITY DEFINER).
 */
export const registerOperationsRoutes: ApiModule<{
  createStore: JobStoreFactory;
  createToolMatrixStore: ToolMatrixStoreFactory;
  registry: ToolRegistry;
}> = (
  app,
  { requireUser, requirePermission },
  { createStore, createToolMatrixStore, registry },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Opérations"];
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const storeOf = (user: { accessToken: string }) => createStore(user.accessToken);
  const matrixOf = (user: { accessToken: string; id: string }) =>
    createToolMatrixStore(user.accessToken, user.id);
  const known = (capability: string): void => {
    if (!registry.list().some((tool) => tool.capability === capability)) {
      throw new AppError("not_found", "Outil inconnu.", {
        userMessage: "Cet outil n'existe pas dans le registre.",
      });
    }
  };

  // ------------------------------------------------------------------ File de traitement
  app.get(
    "/jobs",
    {
      onRequest: guard("jobs.read"),
      schema: {
        tags,
        summary: "File de traitement",
        description:
          "Traitements récents avec leur statut, les compteurs (24 h) et l'état du moteur. À interroger régulièrement pour un suivi en direct.",
        security,
        querystring: jobListQuerySchema,
        response: { 200: jobListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => storeOf(request.currentUser!).list(request.query),
  );

  app.get(
    "/jobs/:id",
    {
      onRequest: guard("jobs.read"),
      schema: {
        tags,
        summary: "Détail et journal d'un traitement",
        security,
        params: idParamsSchema,
        response: { 200: jobDetailSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const detail = await storeOf(request.currentUser!).get(request.params.id);
      if (!detail)
        throw new AppError("not_found", "Traitement introuvable.", {
          userMessage: "Ce traitement est introuvable.",
        });
      return detail;
    },
  );

  app.post(
    "/jobs",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Mettre un traitement en file",
        description:
          "Retourne immédiatement (202) : le traitement s'exécute en arrière-plan, son avancement se suit via `GET /jobs/{id}`.",
        security,
        body: jobEnqueueSchema,
        response: { 202: jobIdResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request, reply) => {
      const id = await storeOf(request.currentUser!).enqueue(request.body);
      return reply.code(202).send({ id });
    },
  );

  app.post(
    "/orchestration/requests",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Soumettre une demande au moteur d'orchestration",
        description:
          "Mission à faire avancer, message à confier au bon directeur, ou événement à traiter. Le moteur choisit l'agent, construit le contexte, invoque le modèle et les outils autorisés, et journalise chaque étape. Retourne immédiatement (202).",
        security,
        body: orchestrationRequestSchema,
        response: { 202: jobIdResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request, reply) => {
      const input = request.body;
      const missionId = "missionId" in input ? input.missionId : undefined;
      const title =
        input.type === "mission"
          ? "Faire avancer une mission"
          : input.type === "message"
            ? `Message : ${input.message.slice(0, 80)}`
            : `Événement : ${input.event}`;
      const id = await storeOf(request.currentUser!).enqueue({
        kind: "orchestrate",
        title,
        priority: 5,
        payload: { request: input },
        ...(missionId ? { missionId } : {}),
        ...(input.type === "message" && input.agentId ? { agentId: input.agentId } : {}),
      });
      return reply.code(202).send({ id });
    },
  );

  app.post(
    "/jobs/:id/cancel",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Annuler un traitement",
        description: "Possible tant que le traitement est en file ou en cours.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).cancel(request.params.id);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/jobs/:id/retry",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Relancer un traitement échoué ou annulé",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).retry(request.params.id);
      return reply.code(204).send(null);
    },
  );

  // ------------------------------------------------------------------ Politiques de relance
  app.get(
    "/job-policies",
    {
      onRequest: guard("jobs.read"),
      schema: {
        tags,
        summary: "Politiques de relance par type de traitement",
        security,
        response: { 200: jobPolicyListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listPolicies() }),
  );

  app.put(
    "/job-policies/:kind",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Modifier la politique de relance d'un type de traitement",
        description:
          "Nombre de tentatives, attente croissante (exponentielle, plafonnée), délai maximal, délai sans battement avant reprise, alerte en cas d'échec.",
        security,
        params: kindParamsSchema,
        body: jobPolicyUpdateSchema,
        response: { 200: jobPolicySchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await store.savePolicy(request.params.kind, request.body);
      const policy = await store.getPolicy(request.params.kind);
      if (!policy) throw new AppError("not_found", "Politique introuvable.");
      return policy;
    },
  );

  // ------------------------------------------------------------------ Planificateur
  app.get(
    "/scheduled-tasks",
    {
      onRequest: guard("jobs.read"),
      schema: {
        tags,
        summary: "Tâches planifiées",
        security,
        response: { 200: scheduledTaskListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listTasks() }),
  );

  app.post(
    "/scheduled-tasks",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Créer une tâche planifiée",
        description:
          "Rapport périodique, surveillance d'indicateur ou contrôle de cohérence, à intervalle fixe ou à heure fixe (jour, semaine, mois) dans un fuseau horaire.",
        security,
        body: scheduledTaskInputSchema,
        response: { 201: jobIdResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request, reply) => {
      const id = await storeOf(request.currentUser!).saveTask(null, request.body);
      return reply.code(201).send({ id });
    },
  );

  app.put(
    "/scheduled-tasks/:id",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Modifier une tâche planifiée",
        security,
        params: idParamsSchema,
        body: scheduledTaskInputSchema,
        response: { 200: jobIdResultSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => ({
      id: await storeOf(request.currentUser!).saveTask(request.params.id, request.body),
    }),
  );

  app.post(
    "/scheduled-tasks/:id/enabled",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Activer ou suspendre une tâche planifiée",
        security,
        params: idParamsSchema,
        body: enabledSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).setTaskEnabled(request.params.id, request.body.enabled);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/scheduled-tasks/:id/run",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Exécuter une tâche planifiée maintenant",
        description: "Met le traitement en file tout de suite, sans décaler la prochaine échéance.",
        security,
        params: idParamsSchema,
        response: { 202: jobIdResultSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      const id = await storeOf(request.currentUser!).runTaskNow(request.params.id);
      return reply.code(202).send({ id });
    },
  );

  app.delete(
    "/scheduled-tasks/:id",
    {
      onRequest: guard("jobs.manage"),
      schema: {
        tags,
        summary: "Supprimer une tâche planifiée",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).deleteTask(request.params.id);
      return reply.code(204).send(null);
    },
  );

  // ------------------------------------------------------------------ Surveillance
  app.get(
    "/agent-runtime",
    {
      onRequest: guard("jobs.read"),
      schema: {
        tags,
        summary: "Surveillance des agents",
        description:
          "Pour chaque agent : santé (au repos, au travail, bloqué sans battement, en échec), dernier battement, dernier résultat, échecs récents.",
        security,
        response: { 200: agentRuntimeListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      const [items, engineAlive] = await Promise.all([
        store.runtimeOverview(),
        store.engineAlive(),
      ]);
      return { items, engineAlive };
    },
  );

  app.get(
    "/consistency",
    {
      onRequest: guard("jobs.read"),
      schema: {
        tags,
        summary: "Contrôle de cohérence",
        description:
          "Anomalies détectées maintenant : missions sans responsable, avancement incohérent, traitements bloqués…",
        security,
        response: { 200: consistencyReportSchema, ...privateErrorResponses() },
      },
    },
    async (request) => storeOf(request.currentUser!).consistency(),
  );

  // ------------------------------------------------------------------ Périmètre d'outils
  app.get(
    "/tool-matrix",
    {
      onRequest: guard("agents.read"),
      schema: {
        tags,
        summary: "Matrice des outils autorisés par agent",
        description:
          "Registre complet : chaque outil du moteur, chaque directeur, l'autorisation accordée (niveau, expiration) et son périmètre (jeux de données, domaines, priorité maximale, appels par exécution). Le moteur vérifie ce périmètre avant chaque exécution d'outil.",
        security,
        response: { 200: toolMatrixSchema, ...privateErrorResponses() },
      },
    },
    async (request) =>
      matrixOf(request.currentUser!).matrix(
        registry.list().map((tool) => ({
          capability: tool.capability,
          name: tool.name,
          title: tool.title,
          description: tool.description,
          effect: tool.effect,
        })),
      ),
  );

  app.put(
    "/tool-matrix/:agentId/:capability/access",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Accorder ou retirer un outil à un agent",
        security,
        params: accessParamsSchema,
        body: accessBodySchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      known(request.params.capability);
      const done = await matrixOf(request.currentUser!).setAccess(
        request.params.agentId,
        request.params.capability,
        request.body.granted,
      );
      if (!done) throw new AppError("not_found", "Outil introuvable.");
      return reply.code(204).send(null);
    },
  );

  app.put(
    "/tool-matrix/:agentId/:capability/constraints",
    {
      onRequest: guard("agents.manage"),
      schema: {
        tags,
        summary: "Définir le périmètre d'un outil pour un agent",
        description:
          "Remplace les contraintes de l'autorisation active. L'outil doit d'abord être accordé (409 sinon).",
        security,
        params: accessParamsSchema,
        body: constraintsBodySchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      known(request.params.capability);
      const done = await matrixOf(request.currentUser!).setConstraints(
        request.params.agentId,
        request.params.capability,
        request.body,
      );
      if (!done)
        throw new AppError("conflict", "Outil non accordé.", {
          userMessage: "Accordez d'abord cet outil à l'agent avant de définir son périmètre.",
        });
      return reply.code(204).send(null);
    },
  );
};
