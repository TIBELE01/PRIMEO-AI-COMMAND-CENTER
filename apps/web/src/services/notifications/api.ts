import "server-only";

import {
  markNotificationsResultSchema,
  notificationListSchema,
  unreadCountSchema,
  type NotificationList,
} from "@primeo/shared";
import type { z } from "zod";
import { getAccessToken } from "@/services/auth/access-token";
import { API_URL } from "@/utils/env";

/** Échec d'un appel à l'API : le statut permet de distinguer session expirée, refus et panne. */
export class NotificationsApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "NotificationsApiError";
    this.status = status;
  }
}

async function call<S extends z.ZodType>(
  path: string,
  schema: S,
  init: { method?: "GET" | "POST"; body?: unknown } = {},
): Promise<z.output<S>> {
  const token = await getAccessToken();
  if (!token) {
    throw new NotificationsApiError("Session absente ou expirée.", 401);
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: init.method ?? "GET",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    throw new NotificationsApiError(
      `API injoignable : ${error instanceof Error ? error.message : String(error)}`,
      null,
    );
  }

  if (!response.ok) {
    throw new NotificationsApiError(`L'API a répondu ${response.status}.`, response.status);
  }
  return schema.parse(await response.json());
}

export function fetchNotifications(options: {
  filter: "all" | "unread";
  limit?: number;
  cursor?: string | undefined;
}): Promise<NotificationList> {
  const params = new URLSearchParams({
    filter: options.filter,
    limit: String(options.limit ?? 20),
  });
  if (options.cursor) params.set("cursor", options.cursor);
  return call(`/notifications?${params.toString()}`, notificationListSchema);
}

export async function fetchUnreadCount(): Promise<number> {
  return (await call("/notifications/unread-count", unreadCountSchema)).unreadCount;
}

export function markNotificationsRead(input: { ids: string[] } | { all: true }) {
  return call("/notifications/mark-read", markNotificationsResultSchema, {
    method: "POST",
    body: input,
  });
}

export function markNotificationsUnread(ids: string[]) {
  return call("/notifications/mark-unread", markNotificationsResultSchema, {
    method: "POST",
    body: { ids },
  });
}
