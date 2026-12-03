import "server-only";

import {
  markNotificationsResultSchema,
  notificationListSchema,
  unreadCountSchema,
  type NotificationList,
} from "@primeo/shared";
import { callApi } from "@/services/api/client";

export function fetchNotifications(options: {
  filter: "all" | "unread";
  limit?: number;
  cursor?: string | undefined;
}): Promise<NotificationList> {
  return callApi("/notifications", {
    schema: notificationListSchema,
    query: { filter: options.filter, limit: options.limit ?? 20, cursor: options.cursor },
  });
}

export async function fetchUnreadCount(): Promise<number> {
  const result = await callApi("/notifications/unread-count", { schema: unreadCountSchema });
  return result.unreadCount;
}

export function markNotificationsRead(input: { ids: string[] } | { all: true }) {
  return callApi("/notifications/mark-read", {
    schema: markNotificationsResultSchema,
    method: "POST",
    body: input,
  });
}

export function markNotificationsUnread(ids: string[]) {
  return callApi("/notifications/mark-unread", {
    schema: markNotificationsResultSchema,
    method: "POST",
    body: { ids },
  });
}
