import {
  dispatchMissionToOpenCode,
  type AgentStore,
  type MissionStore,
  type OpenCodeStore,
} from "@primeo/integrations/supabase";
import { suggestAgentsForMission } from "@primeo/agent-system";
import {
  AppError,
  idParamsSchema,
  missionAssignmentsSchema,
  missionCommentSchema,
  missionCreateSchema,
  missionListQuerySchema,
  missionListSchema,
  missionSchema,
  missionCountsSchema,
  missionStatusChangeSchema,
  missionSuggestInputSchema,
  missionSuggestionsSchema,
  missionUpdateSchema,
  type PermissionCode,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type MissionStoreFactory = (accessToken: string) => MissionStore;
export type MissionAgentStoreFactory = (accessToken: string, userId: string) => AgentStore;

/**
 * Missions : création, lecture, mise à jour, assignation, cycle de vie, commentaires, suppression.
 * Lecture : `missions.read` ; écriture : `missions.manage`. La base applique la machine d'états et
 * journalise chaque changement dans l'historique de la mission.
 */
export const registerMissionRoutes: ApiModule<{
  createStore: MissionStoreFactory;
  createAgentStore: MissionAgentStoreFactory;
  opencodeStore: OpenCodeStore | null;
}> = (
  app,
  { requireUser, requirePermission },
  { createStore, createAgentStore, opencodeStore },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Missions"];
  const storeOf = (user: { accessToken: string }) => createStore(user.accessToken);
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const notFound = () =>
    new AppError("not_found", "Mission introuvable.", {
      userMessage: "Cette mission est introuvable.",
    });
  /** Relit la mission après une écriture, pour renvoyer l'état à jour (statut, historique…). */
  const reload = async (store: MissionStore, id: string) => {
    const mission = await store.get(id);
    if (!mission) throw notFound();
    return mission;
  };

  app.get(
    "/missions",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Lister les missions",
        description:
          "Filtres : statut (ou `scope` ouvert/terminé), priorité, directeur assigné, échéance, recherche. " +
          "La réponse contient aussi le décompte par statut de toutes les missions.",
        security,
        querystring: missionListQuerySchema,
        response: { 200: missionListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => storeOf(request.currentUser!).list(request.query),
  );

  app.get(
    "/missions/counts",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Décompte des missions par statut",
        security,
        response: { 200: missionCountsSchema, ...privateErrorResponses() },
      },
    },
    async (request) => storeOf(request.currentUser!).counts(),
  );

  app.post(
    "/missions/suggest-agents",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Suggérer des directeurs pour une mission",
        description:
          "Compare le contenu de la mission à la fonction, aux responsabilités et à la direction des agents actifs. " +
          "Méthode à base de règles (sans modèle d'IA) ; chaque suggestion indique ses raisons.",
        security,
        body: missionSuggestInputSchema,
        response: { 200: missionSuggestionsSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const agents = await createAgentStore(user.accessToken, user.id).list();
      return { items: suggestAgentsForMission(request.body, agents) };
    },
  );

  app.post(
    "/missions",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Créer une mission",
        description:
          "Crée la mission en brouillon ; si des directeurs sont assignés, elle passe directement à « Assignée ».",
        security,
        body: missionCreateSchema,
        response: { 201: missionSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request, reply) => {
      const store = storeOf(request.currentUser!);
      const id = await store.create(request.body);
      return reply.code(201).send(await reload(store, id));
    },
  );

  app.get(
    "/missions/:id",
    {
      onRequest: guard("missions.read"),
      schema: {
        tags,
        summary: "Détail d'une mission",
        description:
          "Description, directeurs assignés, historique des changements, livrables (rapports et fichiers) et échanges liés.",
        security,
        params: idParamsSchema,
        response: { 200: missionSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => reload(storeOf(request.currentUser!), request.params.id),
  );

  app.patch(
    "/missions/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Modifier une mission",
        description:
          "Titre, description, objectif, livrable attendu, priorité, échéance, progression (0 à 99). Refusé une fois la mission terminée.",
        security,
        params: idParamsSchema,
        body: missionUpdateSchema,
        response: { 200: missionSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await store.update(request.params.id, request.body);
      return reload(store, request.params.id);
    },
  );

  app.put(
    "/missions/:id/assignments",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Assigner ou réassigner des directeurs",
        description:
          "Remplace l'ensemble des directeurs de la mission (12 au plus, un seul responsable). Chaque ajout, retrait ou changement de rôle est journalisé.",
        security,
        params: idParamsSchema,
        body: missionAssignmentsSchema,
        response: { 200: missionSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await store.setAssignments(request.params.id, request.body.assignments);
      return reload(store, request.params.id);
    },
  );

  app.post(
    "/missions/:id/status",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Changer le statut d'une mission",
        description:
          "Cycle de vie : brouillon → assignée → en cours → à valider → validée → clôturée (blocage, échec et annulation possibles). " +
          "Un motif est exigé pour bloquer, échouer, annuler ou demander une reprise ; un livrable pour soumettre.",
        security,
        params: idParamsSchema,
        body: missionStatusChangeSchema,
        response: { 200: missionSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await store.changeStatus(request.params.id, request.body);
      return reload(store, request.params.id);
    },
  );

  app.post(
    "/missions/:id/execute",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Lancer l'exécution réelle d'une mission par le DG IA",
        description:
          "Dispatch un brief structuré via Primeo Link vers `dg-ia` et suit le retour réel : " +
          "livrable et passage en « à valider », ou blocage motivé avec notification fondateur. " +
          "Aucun statut n'est conclu sans exécution vérifiée.",
        security,
        params: idParamsSchema,
        body: z.object({ note: z.string().trim().max(2000).optional() }).optional(),
        response: {
          200: z.object({
            mission: missionSchema,
            dispatch: z.object({ threadId: z.uuid(), messageId: z.uuid() }),
          }),
          ...privateErrorResponses(400, 404, 409, 503),
        },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      const mission = await store.get(request.params.id);
      if (!mission) throw notFound();
      if (!["pending", "in_progress", "blocked"].includes(mission.status)) {
        throw new AppError(
          "conflict",
          `Exécution impossible depuis le statut « ${mission.status} » : assignez ou reprenez la mission d'abord.`,
        );
      }
      if (!opencodeStore) {
        throw new AppError(
          "dependency_unavailable",
          "Pont Primeo Link indisponible : le connecteur local n'est pas actif.",
        );
      }
      if (mission.status !== "in_progress") {
        await store.changeStatus(mission.id, {
          to: "in_progress",
          ...(mission.status === "blocked"
            ? { note: request.body?.note?.trim() || "Relance contrôlée de l'exécution IA." }
            : {}),
        });
      }
      const dispatch = await dispatchMissionToOpenCode(opencodeStore, {
        id: mission.id,
        reference: mission.reference,
        title: mission.title,
        description: mission.description ?? mission.objective,
        status: "in_progress",
        assignees: mission.assignees.map((assignee) => ({
          agentId: assignee.agentId,
          displayName: assignee.displayName,
          role: assignee.role,
        })),
      });
      return { mission: await reload(store, mission.id), dispatch };
    },
  );

  app.post(
    "/missions/:id/comments",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Commenter une mission",
        description: "Ajoute un commentaire à l'historique de la mission.",
        security,
        params: idParamsSchema,
        body: missionCommentSchema,
        response: { 200: missionSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      await store.comment(request.params.id, request.body.note);
      return reload(store, request.params.id);
    },
  );

  app.delete(
    "/missions/:id",
    {
      onRequest: guard("missions.manage"),
      schema: {
        tags,
        summary: "Supprimer une mission",
        description:
          "Seule une mission en brouillon ou annulée peut être supprimée ; les autres se conservent pour l'historique.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(404, 409) },
      },
    },
    async (request, reply) => {
      await storeOf(request.currentUser!).remove(request.params.id);
      return reply.code(204).send(null);
    },
  );
};
