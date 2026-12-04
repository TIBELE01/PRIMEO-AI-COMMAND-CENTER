import { randomUUID } from "node:crypto";
import type { FileCategory, FileLink, StoredFile } from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { DatabaseError } from "./errors";
import { unwrap } from "./query";

const BUCKET = "files";
export const SIGNED_URL_SECONDS = 60;

export interface NewFile {
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  category: FileCategory;
  description: string | null;
  content: Uint8Array;
}

export interface FileListFilter {
  category?: FileCategory | undefined;
  entityType?: FileLink["entityType"] | undefined;
  entityId?: string | undefined;
  limit: number;
}

/** Fichiers et stockage : les lignes sont sous RLS, les objets dans un bucket privé. */
export interface FileStore {
  upload(file: NewFile): Promise<StoredFile>;
  list(filter: FileListFilter): Promise<StoredFile[]>;
  get(id: string): Promise<StoredFile | null>;
  update(
    id: string,
    patch: { category?: FileCategory | undefined; description?: string | null | undefined },
  ): Promise<StoredFile | null>;
  /** Supprime la ligne (et ses liens) puis l'objet. Vrai si le fichier existait. */
  remove(id: string): Promise<boolean>;
  /** URL signée de courte durée ; journalise le téléchargement. Null si introuvable. */
  signedDownload(id: string): Promise<{ url: string; name: string } | null>;
  link(
    id: string,
    link: { entityType: FileLink["entityType"]; entityId: string },
  ): Promise<StoredFile | null>;
  unlink(id: string, linkId: string): Promise<boolean>;
}

const COLUMNS =
  "id, original_name, mime_type, size_bytes, sha256, category, description, uploaded_by, created_at, storage_path, file_links(id, entity_type, entity_id)";

type Row = {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  category: FileCategory;
  description: string | null;
  uploaded_by: string | null;
  created_at: string;
  storage_path: string;
  file_links: { id: string; entity_type: FileLink["entityType"]; entity_id: string }[] | null;
};

function toFile(row: Row): StoredFile {
  return {
    id: row.id,
    name: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    category: row.category,
    description: row.description,
    uploadedBy: row.uploaded_by,
    createdAt: new Date(row.created_at).toISOString(),
    links: (row.file_links ?? []).map((link) => ({
      id: link.id,
      entityType: link.entity_type,
      entityId: link.entity_id,
    })),
  };
}

export function createFileStore(client: TypedSupabaseClient, userId: string): FileStore {
  const fetchRow = async (id: string): Promise<Row | null> =>
    unwrap(
      await client.from("files").select(COLUMNS).eq("id", id).maybeSingle(),
    ) as unknown as Row | null;

  return {
    async upload(file) {
      const id = randomUUID();
      const storagePath = `${file.category}/${id}/${file.name}`;
      // 1. La ligne d'abord : la politique du bucket n'accepte que les objets déjà référencés,
      //    par la personne qui dépose, avec la permission et le réglage d'activation.
      unwrap(
        await client.from("files").insert({
          id,
          storage_path: storagePath,
          original_name: file.name,
          mime_type: file.mimeType,
          size_bytes: file.sizeBytes,
          sha256: file.sha256,
          category: file.category,
          description: file.description,
          uploaded_by: userId,
        }),
      );
      // 2. L'objet ensuite ; en cas d'échec la ligne est retirée (pas de fichier fantôme).
      const { error } = await client.storage.from(BUCKET).upload(storagePath, file.content, {
        contentType: file.mimeType,
        upsert: false,
      });
      if (error) {
        await client.from("files").delete().eq("id", id);
        throw new DatabaseError({ message: error.message });
      }
      const row = await fetchRow(id);
      if (!row) throw new DatabaseError({ message: "Fichier introuvable après dépôt." });
      return toFile(row);
    },

    async list(filter) {
      const embed = filter.entityType && filter.entityId ? "file_links!inner" : "file_links";
      let query = client
        .from("files")
        .select(COLUMNS.replace("file_links(", `${embed}(`))
        .order("created_at", { ascending: false })
        .limit(filter.limit);
      if (filter.category) query = query.eq("category", filter.category);
      if (filter.entityType && filter.entityId) {
        query = query
          .eq("file_links.entity_type", filter.entityType)
          .eq("file_links.entity_id", filter.entityId);
      }
      const rows = unwrap(await query) as unknown as Row[] | null;
      return (rows ?? []).map(toFile);
    },

    async get(id) {
      const row = await fetchRow(id);
      return row ? toFile(row) : null;
    },

    async update(id, patch) {
      const changes: { category?: FileCategory; description?: string | null } = {};
      if (patch.category !== undefined) changes.category = patch.category;
      if (patch.description !== undefined) changes.description = patch.description;
      const updated = unwrap(
        await client.from("files").update(changes).eq("id", id).select("id").maybeSingle(),
      );
      if (!updated) return null;
      const row = await fetchRow(id);
      return row ? toFile(row) : null;
    },

    async remove(id) {
      const row = await fetchRow(id);
      if (!row) return false;
      const deleted = unwrap(await client.from("files").delete().eq("id", id).select("id"));
      if (!deleted || deleted.length === 0) return false;
      // L'objet part ensuite ; s'il reste orphelin, la base ne le référence plus.
      await client.storage.from(BUCKET).remove([row.storage_path]);
      return true;
    },

    async signedDownload(id) {
      const row = await fetchRow(id);
      if (!row) return null;
      const { data, error } = await client.storage
        .from(BUCKET)
        .createSignedUrl(row.storage_path, SIGNED_URL_SECONDS, { download: row.original_name });
      if (error || !data) throw new DatabaseError({ message: error?.message ?? "URL non créée." });
      unwrap(await client.rpc("record_file_download", { p_id: id }));
      return { url: data.signedUrl, name: row.original_name };
    },

    async link(id, link) {
      unwrap(
        await client.from("file_links").insert({
          file_id: id,
          entity_type: link.entityType,
          entity_id: link.entityId,
          created_by: userId,
        }),
      );
      const row = await fetchRow(id);
      return row ? toFile(row) : null;
    },

    async unlink(id, linkId) {
      const deleted = unwrap(
        await client.from("file_links").delete().eq("id", linkId).eq("file_id", id).select("id"),
      );
      return (deleted?.length ?? 0) > 0;
    },
  };
}
