import "server-only";

import {
  conversationDetailSchema,
  conversationPageSchema,
  conversationSearchResultSchema,
  roomCreatedSchema,
  type ConversationListQuery,
  type ConversationSearchQuery,
  type ConversationUpdate,
  type RoomCreate,
} from "@primeo/shared";
import { callApi } from "@/services/api/client";

export const fetchConversations = (query: ConversationListQuery = {}) =>
  callApi("/conversations", {
    schema: conversationPageSchema,
    query: {
      status: query.status,
      kind: query.kind,
      agentId: query.agentId,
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
