"use server";

import {
  conversationOrganizeSchema,
  folderCreateSchema,
  folderUpdateSchema,
  messageSearchQuerySchema,
  messageTemplateCreateSchema,
  messageTemplateUpdateSchema,
  type ConversationFolder,
  type ConversationOrganize,
  type FolderCreate,
  type FolderUpdate,
  type MessageSearchResult,
  type MessageTemplate,
  type MessageTemplateCreate,
  type MessageTemplateUpdate,
  conversationSearchQuerySchema,
  conversationUpdateSchema,
  idParamsSchema,
  participantsUpdateSchema,
  roomCreateSchema,
  MAX_FILE_SIZE_BYTES,
  type ConversationDetail,
  type ConversationPage,
  type ConversationSearchHit,
  type ConversationListQuery,
  type ConversationSummary,
  type ConversationUpdate,
  type RoomCreate,
  type StoredFile,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/services/api/action-result";
import { uploadFile } from "@/services/files/api";
import * as api from "./api";

const invalid = (message: string): ActionResult<never> => ({ ok: false, message });
const validId = (id: string) => idParamsSchema.safeParse({ id }).success;

export async function listConversationsAction(
  query: Omit<ConversationListQuery, "pinned"> & { pinned?: boolean | undefined },
): Promise<ActionResult<ConversationPage>> {
  return runAction("communication", "Impossible de charger les conversations.", () =>
    api.fetchConversations(query),
  );
}

export async function searchConversationsAction(
  input: unknown,
): Promise<ActionResult<ConversationSearchHit[]>> {
  const parsed = conversationSearchQuerySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Recherche invalide.");
  return runAction("communication", "La recherche a échoué.", async () => {
    const result = await api.searchConversations(parsed.data);
    return result.items;
  });
}

export async function loadConversationAction(
  id: string,
): Promise<ActionResult<ConversationDetail>> {
  if (!validId(id)) return invalid("Conversation invalide.");
  return runAction("communication", "Impossible de charger la conversation.", () =>
    api.fetchConversation(id),
  );
}

/** Renommer (titre définitif) ou archiver / désarchiver. */
export async function updateConversationAction(
  id: string,
  change: ConversationUpdate,
): Promise<ActionResult<ConversationDetail>> {
  if (!validId(id)) return invalid("Conversation invalide.");
  const parsed = conversationUpdateSchema.safeParse(change);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Modification invalide.");
  const result = await runAction("communication", "Impossible de modifier la conversation.", () =>
    api.updateConversation(id, parsed.data),
  );
  if (result.ok) revalidatePath("/communications");
  return result;
}

export async function createRoomAction(
  input: RoomCreate,
): Promise<ActionResult<ConversationSummary>> {
  const parsed = roomCreateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Salle invalide.");
  const result = await runAction("communication", "Impossible de créer cette conversation.", () =>
    api.createRoom(parsed.data),
  );
  if (result.ok) revalidatePath("/communications");
  return result.ok ? { ok: true, data: result.data.conversation } : result;
}

export async function setParticipantsAction(
  id: string,
  agentIds: string[],
): Promise<ActionResult<ConversationSummary>> {
  if (!validId(id)) return invalid("Conversation invalide.");
  const parsed = participantsUpdateSchema.safeParse({ agentIds });
  if (!parsed.success) return invalid("Une salle réunit de 2 à 12 directeurs.");
  const result = await runAction("communication", "Impossible de modifier les participants.", () =>
    api.setParticipants(id, parsed.data.agentIds),
  );
  return result.ok ? { ok: true, data: result.data.conversation } : result;
}

/** Pièce jointe d'un message : déposée dans les fichiers, puis référencée par son identifiant. */
export async function uploadAttachmentAction(form: FormData): Promise<ActionResult<StoredFile>> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return invalid("Choisissez un fichier.");
  if (file.size > MAX_FILE_SIZE_BYTES) return invalid("Ce fichier dépasse 25 Mo.");
  const ordered = new FormData();
  ordered.set("category", "agent_document");
  ordered.set("description", "Pièce jointe de conversation");
  ordered.set("file", file, file.name);
  const result = await runAction("communication", "Impossible de déposer ce fichier.", () =>
    uploadFile(ordered),
  );
  if (result.ok) revalidatePath("/files");
  return result;
}

/** Épingler / désépingler et/ou classer dans un dossier (`folderId: null` : hors dossier). */
export async function organizeConversationAction(
  id: string,
  change: ConversationOrganize,
): Promise<ActionResult<ConversationSummary>> {
  if (!validId(id)) return invalid("Conversation invalide.");
  const parsed = conversationOrganizeSchema.safeParse(change);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Modification invalide.");
  const result = await runAction("communication", "Impossible de classer la conversation.", () =>
    api.organizeConversation(id, parsed.data),
  );
  if (result.ok) revalidatePath("/communications");
  return result.ok ? { ok: true, data: result.data.conversation } : result;
}

export async function searchMessagesAction(
  input: unknown,
): Promise<ActionResult<MessageSearchResult>> {
  const parsed = messageSearchQuerySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Recherche invalide.");
  return runAction("communication", "La recherche a échoué.", () =>
    api.searchMessages(parsed.data),
  );
}

// --- Dossiers ------------------------------------------------------------------------------
export async function listFoldersAction(): Promise<ActionResult<ConversationFolder[]>> {
  return runAction("communication", "Impossible de charger les dossiers.", async () => {
    const result = await api.fetchFolders();
    return result.items;
  });
}

export async function createFolderAction(
  input: FolderCreate,
): Promise<ActionResult<ConversationFolder>> {
  const parsed = folderCreateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dossier invalide.");
  const result = await runAction("communication", "Impossible de créer le dossier.", () =>
    api.createFolder(parsed.data),
  );
  if (result.ok) revalidatePath("/communications");
  return result;
}

export async function updateFolderAction(
  id: string,
  change: FolderUpdate,
): Promise<ActionResult<ConversationFolder>> {
  if (!validId(id)) return invalid("Dossier invalide.");
  const parsed = folderUpdateSchema.safeParse(change);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dossier invalide.");
  const result = await runAction("communication", "Impossible de modifier le dossier.", () =>
    api.updateFolder(id, parsed.data),
  );
  if (result.ok) revalidatePath("/communications");
  return result;
}

export async function deleteFolderAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Dossier invalide.");
  const result = await runAction("communication", "Impossible de supprimer le dossier.", () =>
    api.deleteFolder(id),
  );
  if (result.ok) revalidatePath("/communications");
  return result;
}

// --- Modèles de messages -------------------------------------------------------------------
export async function createTemplateAction(
  input: MessageTemplateCreate,
): Promise<ActionResult<MessageTemplate>> {
  const parsed = messageTemplateCreateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Modèle invalide.");
  const result = await runAction("communication", "Impossible de créer le modèle.", () =>
    api.createTemplate(parsed.data),
  );
  if (result.ok) revalidatePath("/communications/templates");
  return result;
}

export async function updateTemplateAction(
  id: string,
  change: MessageTemplateUpdate,
): Promise<ActionResult<MessageTemplate>> {
  if (!validId(id)) return invalid("Modèle invalide.");
  const parsed = messageTemplateUpdateSchema.safeParse(change);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Modèle invalide.");
  const result = await runAction("communication", "Impossible de modifier le modèle.", () =>
    api.updateTemplate(id, parsed.data),
  );
  if (result.ok) revalidatePath("/communications/templates");
  return result;
}

export async function deleteTemplateAction(id: string): Promise<ActionResult<null>> {
  if (!validId(id)) return invalid("Modèle invalide.");
  const result = await runAction("communication", "Impossible de supprimer le modèle.", () =>
    api.deleteTemplate(id),
  );
  if (result.ok) revalidatePath("/communications/templates");
  return result;
}
