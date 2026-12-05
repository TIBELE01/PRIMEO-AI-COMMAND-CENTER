import type { WorkspaceStore } from "@primeo/integrations/supabase";
import {
  conversationFolderSchema,
  folderCreateSchema,
  folderListSchema,
  folderUpdateSchema,
  idParamsSchema,
  messageSearchQuerySchema,
  messageSearchResultSchema,
  messageTemplateCreateSchema,
  messageTemplateListSchema,
  messageTemplateSchema,
  messageTemplateUpdateSchema,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type WorkspaceStoreFactory = (accessToken: string) => WorkspaceStore;

/**
 * Espace de travail du PDG : recherche avancée dans les messages, dossiers de conversations,
 * modèles de messages personnels. Dossiers et modèles appartiennent à la personne connectée (RLS).
 */
export const registerWorkspaceRoutes: ApiModule<{ createWorkspaceStore: WorkspaceStoreFactory }> = (
  app,
  { requireUser, requirePermission },
  { createWorkspaceStore },
) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Communication"];
  const read = [requireUser, requirePermission("agents.read")];
  const write = [requireUser, requirePermission("agents.invoke")];
  const store = (request: { currentUser: { accessToken: string } | null }) =>
    createWorkspaceStore(request.currentUser!.accessToken);

  // --- Recherche avancée ------------------------------------------------------------------
  app.get(
    "/messages/search",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Recherche avancée dans les messages",
        description:
          "Par mot-clé (plein texte français), directeur, période (`from` inclus, `to` exclu) et type de message : `mission`, `report` (synthèse, livrable) ou `decision`. Tri par pertinence, du plus récent ou du plus ancien ; `total` permet la pagination (`limit`, `offset`) et l'export. Les messages remplacés (régénération, édition) sont exclus. Les mots trouvés sont encadrés par « << » et « >> » dans l'extrait.",
        security,
        querystring: messageSearchQuerySchema,
        response: { 200: messageSearchResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => store(request).searchMessages(request.query),
  );

  // --- Dossiers -----------------------------------------------------------------------------
  app.get(
    "/conversation-folders",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Lister mes dossiers de conversations",
        security,
        response: { 200: folderListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await store(request).listFolders() }),
  );

  app.post(
    "/conversation-folders",
    {
      onRequest: write,
      schema: {
        tags,
        summary: "Créer un dossier de conversations",
        security,
        body: folderCreateSchema,
        response: { 201: conversationFolderSchema, ...privateErrorResponses(400, 409) },
      },
    },
    async (request, reply) => reply.code(201).send(await store(request).createFolder(request.body)),
  );

  app.patch(
    "/conversation-folders/:id",
    {
      onRequest: write,
      schema: {
        tags,
        summary: "Renommer ou recolorer un dossier",
        security,
        params: idParamsSchema,
        body: folderUpdateSchema,
        response: { 200: conversationFolderSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => store(request).updateFolder(request.params.id, request.body),
  );

  app.delete(
    "/conversation-folders/:id",
    {
      onRequest: write,
      schema: {
        tags,
        summary: "Supprimer un dossier",
        description:
          "Les conversations qu'il contient ne sont pas supprimées : elles sortent du dossier.",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      await store(request).deleteFolder(request.params.id);
      return reply.code(204).send(null);
    },
  );

  // --- Modèles de messages ------------------------------------------------------------------
  app.get(
    "/message-templates",
    {
      onRequest: read,
      schema: {
        tags,
        summary: "Lister mes modèles de messages",
        description:
          "Modèles personnels. Les modèles intégrés (rapport hebdomadaire, point sur une mission…) sont fournis par l'application et ne figurent pas ici.",
        security,
        response: { 200: messageTemplateListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await store(request).listTemplates() }),
  );

  app.post(
    "/message-templates",
    {
      onRequest: write,
      schema: {
        tags,
        summary: "Créer un modèle de message",
        description:
          "Le corps peut contenir des variables `{{nom}}` renseignées à l'utilisation ; le raccourci (`/hebdo`) est unique par personne.",
        security,
        body: messageTemplateCreateSchema,
        response: { 201: messageTemplateSchema, ...privateErrorResponses(400, 409) },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await store(request).createTemplate(request.body)),
  );

  app.patch(
    "/message-templates/:id",
    {
      onRequest: write,
      schema: {
        tags,
        summary: "Modifier un modèle de message",
        security,
        params: idParamsSchema,
        body: messageTemplateUpdateSchema,
        response: { 200: messageTemplateSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => store(request).updateTemplate(request.params.id, request.body),
  );

  app.delete(
    "/message-templates/:id",
    {
      onRequest: write,
      schema: {
        tags,
        summary: "Supprimer un modèle de message",
        security,
        params: idParamsSchema,
        response: { 204: z.null(), ...privateErrorResponses(400, 404) },
      },
    },
    async (request, reply) => {
      await store(request).deleteTemplate(request.params.id);
      return reply.code(204).send(null);
    },
  );
};
