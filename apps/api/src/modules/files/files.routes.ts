import { createHash } from "node:crypto";
import multipart from "@fastify/multipart";
import type { AppSettingsStore, FileStore } from "@primeo/integrations/supabase";
import {
  AppError,
  fileCategorySchema,
  fileDownloadSchema,
  fileLinkInputSchema,
  fileListQuerySchema,
  fileUpdateSchema,
  idParamsSchema,
  MAX_FILE_SIZE_BYTES,
  resolveMimeType,
  sanitizeFileName,
  storedFileListSchema,
  storedFileSchema,
  type FileCategory,
} from "@primeo/shared";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type FileStoreFactory = (accessToken: string, userId: string) => FileStore;
export type SettingsReaderFactory = (accessToken: string) => Pick<AppSettingsStore, "get">;

const linkParamsSchema = z.object({ id: z.uuid(), linkId: z.uuid() });

/**
 * Fichiers : bucket privé, lignes sous RLS, URL de téléchargement signées et éphémères.
 * L'API valide en plus ce que la base ne peut pas voir : cohérence du contenu et du type déclaré,
 * nom nettoyé, empreinte SHA-256.
 */
export const registerFileRoutes: ApiModule<{
  createStore: FileStoreFactory;
  createSettingsReader: SettingsReaderFactory;
}> = (app, { requireUser, requirePermission }, { createStore, createSettingsReader }) => {
  // Plugin encapsulé : le traitement multipart ne s'applique qu'aux routes de ce module.
  void app.register(async (instance) => {
    const scoped = instance.withTypeProvider<ZodTypeProvider>();
    const security = [{ bearerAuth: [] }];
    const storeOf = (user: { accessToken: string; id: string }) =>
      createStore(user.accessToken, user.id);
    const notFound = () =>
      new AppError("not_found", "Fichier introuvable.", {
        userMessage: "Ce fichier est introuvable.",
      });

    // Le plugin n'agit que dans ce module (encapsulation) ; les autres routes gardent leur JSON.
    await scoped.register(multipart, {
      limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1, fields: 5, parts: 7 },
    });

    scoped.get(
      "/files",
      {
        onRequest: [requireUser, requirePermission("files.read")],
        schema: {
          tags: ["Fichiers"],
          summary: "Lister les fichiers",
          description:
            "Filtrable par catégorie ou par entité liée (rapport, mission, agent, validation).",
          security,
          querystring: fileListQuerySchema,
          response: { 200: storedFileListSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => ({ items: await storeOf(request.currentUser!).list(request.query) }),
    );

    scoped.post(
      "/files",
      {
        onRequest: [requireUser, requirePermission("files.upload")],
        schema: {
          tags: ["Fichiers"],
          summary: "Déposer un fichier",
          description:
            "Envoi `multipart/form-data` : champs `category` et `description` (facultatif) AVANT le champ `file`. 25 Mo maximum ; types autorisés : PDF, images, texte, CSV, Markdown, JSON, documents Office. Le contenu doit correspondre au type déclaré.",
          security,
          consumes: ["multipart/form-data"],
          response: { 201: storedFileSchema, ...privateErrorResponses(400, 413) },
        },
      },
      async (request, reply) => {
        const user = request.currentUser!;
        const flag = await createSettingsReader(user.accessToken).get("feature.file_uploads");
        if (flag && flag.value === false) {
          throw new AppError("forbidden", "Dépôt désactivé (feature.file_uploads).", {
            userMessage: "Le dépôt de fichiers est désactivé dans la configuration.",
          });
        }

        const fields: Record<string, string> = {};
        let upload: { name: string; declared: string; content: Buffer } | null = null;
        for await (const part of request.parts()) {
          if (part.type === "field") {
            fields[part.fieldname] = String(part.value);
            continue;
          }
          if (part.fieldname !== "file" || upload) {
            part.file.resume();
            throw new AppError("validation_error", "Partie inattendue.", {
              details: [{ field: part.fieldname, message: "Champ de fichier inattendu." }],
            });
          }
          const content = await part.toBuffer(); // lève FST_REQ_FILE_TOO_LARGE au-delà de 25 Mo
          upload = { name: part.filename, declared: part.mimetype, content };
        }
        if (!upload || upload.content.length === 0) {
          throw new AppError("validation_error", "Fichier absent ou vide.", {
            details: [{ field: "file", message: "Choisissez un fichier non vide." }],
          });
        }

        const category = fileCategorySchema.safeParse(fields.category ?? "other");
        const description = z
          .string()
          .trim()
          .max(500)
          .safeParse(fields.description ?? "");
        if (!category.success || !description.success) {
          throw new AppError("validation_error", "Métadonnées invalides.", {
            details: [
              ...(category.success ? [] : [{ field: "category", message: "Catégorie inconnue." }]),
              ...(description.success
                ? []
                : [{ field: "description", message: "500 caractères au maximum." }]),
            ],
          });
        }
        const mimeType = resolveMimeType(upload.declared, upload.content);
        if (!mimeType) {
          throw new AppError("validation_error", "Type ou contenu de fichier refusé.", {
            userMessage:
              "Ce type de fichier n'est pas accepté, ou son contenu ne correspond pas à son type.",
            details: [{ field: "file", message: "Type de fichier non accepté." }],
          });
        }

        const stored = await storeOf(user).upload({
          name: sanitizeFileName(upload.name),
          mimeType,
          sizeBytes: upload.content.length,
          sha256: createHash("sha256").update(upload.content).digest("hex"),
          category: category.data as FileCategory,
          description: description.data === "" ? null : description.data,
          content: upload.content,
        });
        return reply.status(201).send(stored);
      },
    );

    scoped.get(
      "/files/:id",
      {
        onRequest: [requireUser, requirePermission("files.read")],
        schema: {
          tags: ["Fichiers"],
          summary: "Détail d'un fichier",
          security,
          params: idParamsSchema,
          response: { 200: storedFileSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        const file = await storeOf(request.currentUser!).get(request.params.id);
        if (!file) throw notFound();
        return file;
      },
    );

    scoped.patch(
      "/files/:id",
      {
        onRequest: [requireUser, requirePermission("files.upload")],
        schema: {
          tags: ["Fichiers"],
          summary: "Modifier la catégorie ou la description",
          security,
          params: idParamsSchema,
          body: fileUpdateSchema,
          response: { 200: storedFileSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        const file = await storeOf(request.currentUser!).update(request.params.id, request.body);
        if (!file) throw notFound();
        return file;
      },
    );

    scoped.delete(
      "/files/:id",
      {
        onRequest: [requireUser, requirePermission("files.delete")],
        schema: {
          tags: ["Fichiers"],
          summary: "Supprimer un fichier",
          description: "Supprime le fichier et ses rattachements. Suppression journalisée.",
          security,
          params: idParamsSchema,
          response: { 200: z.object({ deleted: z.literal(true) }), ...privateErrorResponses(404) },
        },
      },
      async (request) => {
        if (!(await storeOf(request.currentUser!).remove(request.params.id))) throw notFound();
        return { deleted: true as const };
      },
    );

    scoped.get(
      "/files/:id/download",
      {
        onRequest: [requireUser, requirePermission("files.read")],
        schema: {
          tags: ["Fichiers"],
          summary: "Lien de téléchargement temporaire",
          description:
            "Renvoie une URL signée valable 60 secondes. Le téléchargement est journalisé.",
          security,
          params: idParamsSchema,
          response: { 200: fileDownloadSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => {
        const link = await storeOf(request.currentUser!).signedDownload(request.params.id);
        if (!link) throw notFound();
        return { url: link.url, name: link.name, expiresInSeconds: 60 };
      },
    );

    scoped.post(
      "/files/:id/links",
      {
        onRequest: [requireUser, requirePermission("files.upload")],
        schema: {
          tags: ["Fichiers"],
          summary: "Rattacher un fichier à une entité",
          description: "Rapport, mission, agent ou demande de validation existants.",
          security,
          params: idParamsSchema,
          body: fileLinkInputSchema,
          response: { 201: storedFileSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request, reply) => {
        const file = await storeOf(request.currentUser!).link(request.params.id, request.body);
        if (!file) throw notFound();
        return reply.status(201).send(file);
      },
    );

    scoped.delete(
      "/files/:id/links/:linkId",
      {
        onRequest: [requireUser, requirePermission("files.upload")],
        schema: {
          tags: ["Fichiers"],
          summary: "Détacher un fichier d'une entité",
          security,
          params: linkParamsSchema,
          response: { 200: z.object({ unlinked: z.literal(true) }), ...privateErrorResponses(404) },
        },
      },
      async (request) => {
        if (
          !(await storeOf(request.currentUser!).unlink(request.params.id, request.params.linkId))
        ) {
          throw notFound();
        }
        return { unlinked: true as const };
      },
    );
  });
};
