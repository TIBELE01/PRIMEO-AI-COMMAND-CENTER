import "server-only";

import {
  conversationDetailSchema,
  conversationFolderSchema,
  voiceStatusSchema,
  folderListSchema,
  messageSearchResultSchema,
  messageTemplateListSchema,
  messageTemplateSchema,
  type ConversationOrganize,
  type FolderCreate,
  type FolderUpdate,
  type MessageSearchQuery,
  type MessageTemplateCreate,
  type MessageTemplateUpdate,
  conversationPageSchema,
  conversationSearchResultSchema,
  roomCreatedSchema,
  type ConversationListQuery,
  type ConversationSearchQuery,
  type ConversationUpdate,
  type RoomCreate,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const nothing = z.null();

export const fetchConversations = (
  query: Omit<ConversationListQuery, "pinned"> & { pinned?: boolean | undefined } = {},
) =>
  callApi("/conversations", {
    schema: conversationPageSchema,
    query: {
      status: query.status,
      kind: query.kind,
      agentId: query.agentId,
      folderId: query.folderId,
      pinned: query.pinned === undefined ? undefined : String(query.pinned),
      before: query.before,
      limit: query.limit === undefined ? undefined : Number(query.limit),
    },
  });

export const searchConversations = (query: ConversationSearchQuery) =>
  callApi("/conversations/search", {
    schema: conversationSearchResultSchema,
    query: {
      q: query.q,
      status: query.status,
      kind: query.kind,
      agentId: query.agentId,
      limit: query.limit === undefined ? undefined : Number(query.limit),
    },
  });

export const fetchConversation = (id: string) =>
  callApi(`/conversations/${id}`, { schema: conversationDetailSchema });

export const updateConversation = (id: string, body: ConversationUpdate) =>
  callApi(`/conversations/${id}`, { schema: conversationDetailSchema, method: "PATCH", body });

export const createRoom = (body: RoomCreate) =>
  callApi("/conversations/rooms", { schema: roomCreatedSchema, method: "POST", body });

export const setParticipants = (id: string, agentIds: string[]) =>
  callApi(`/conversations/${id}/participants`, {
    schema: roomCreatedSchema,
    method: "PUT",
    body: { agentIds },
  });

export const organizeConversation = (id: string, body: ConversationOrganize) =>
  callApi(`/conversations/${id}/organization`, {
    schema: roomCreatedSchema,
    method: "PUT",
    body,
  });

// --- Recherche avancée -------------------------------------------------------------------
export const searchMessages = (query: MessageSearchQuery) =>
  callApi("/messages/search", {
    schema: messageSearchResultSchema,
    query: {
      q: query.q,
      agentId: query.agentId,
      from: query.from,
      to: query.to,
      type: query.type,
      sort: query.sort,
      status: query.status,
      limit: query.limit === undefined ? undefined : Number(query.limit),
      offset: query.offset === undefined ? undefined : Number(query.offset),
    },
  });

// --- Dossiers ------------------------------------------------------------------------------
export const fetchFolders = () => callApi("/conversation-folders", { schema: folderListSchema });
export const createFolder = (body: FolderCreate) =>
  callApi("/conversation-folders", { schema: conversationFolderSchema, method: "POST", body });
export const updateFolder = (id: string, body: FolderUpdate) =>
  callApi(`/conversation-folders/${id}`, {
    schema: conversationFolderSchema,
    method: "PATCH",
    body,
  });
export const deleteFolder = (id: string) =>
  callApi(`/conversation-folders/${id}`, { schema: nothing, method: "DELETE" });

// --- Modèles de messages -------------------------------------------------------------------
export const fetchTemplates = () =>
  callApi("/message-templates", { schema: messageTemplateListSchema });
export const createTemplate = (body: MessageTemplateCreate) =>
  callApi("/message-templates", { schema: messageTemplateSchema, method: "POST", body });
export const updateTemplate = (id: string, body: MessageTemplateUpdate) =>
  callApi(`/message-templates/${id}`, { schema: messageTemplateSchema, method: "PATCH", body });
export const deleteTemplate = (id: string) =>
  callApi(`/message-templates/${id}`, { schema: nothing, method: "DELETE" });

// --- Voix ----------------------------------------------------------------------------------
export const fetchVoiceStatus = () => callApi("/voice/status", { schema: voiceStatusSchema });
