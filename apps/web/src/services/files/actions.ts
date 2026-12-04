"use server";

import {
  fileCategorySchema,
  idParamsSchema,
  MAX_FILE_SIZE_BYTES,
  type StoredFile,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/services/api/action-result";
import { deleteFile, uploadFile } from "./api";

/** Dépôt : contrôles rapides ici (retour immédiat), contrôles de fond par l'API. */
export async function uploadFileAction(form: FormData): Promise<ActionResult<StoredFile>> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return {
      ok: false,
      message: "Choisissez un fichier.",
      fieldErrors: { file: "Fichier requis." },
    };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      message: "Ce fichier dépasse 25 Mo.",
      fieldErrors: { file: "25 Mo maximum." },
    };
  }
  if (!fileCategorySchema.safeParse(form.get("category")).success) {
    return {
      ok: false,
      message: "Choisissez une catégorie.",
      fieldErrors: { category: "Requis." },
    };
  }
  // Champs d'abord, fichier en dernier : l'API lit le flux dans l'ordre.
  const ordered = new FormData();
  ordered.set("category", String(form.get("category")));
  ordered.set("description", String(form.get("description") ?? ""));
  ordered.set("file", file, file.name);
  const result = await runAction("files", "Impossible de déposer ce fichier.", () =>
    uploadFile(ordered),
  );
  if (result.ok) revalidatePath("/files");
  return result;
}

export async function deleteFileAction(id: string): Promise<ActionResult<unknown>> {
  const parsed = idParamsSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, message: "Fichier invalide." };
  const result = await runAction("files", "Impossible de supprimer ce fichier.", () =>
    deleteFile(parsed.data.id),
  );
  if (result.ok) revalidatePath("/files");
  return result;
}
