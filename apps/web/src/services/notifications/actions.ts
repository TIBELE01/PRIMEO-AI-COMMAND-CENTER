"use server";

import type { NotificationList } from "@primeo/shared";
import { runAction } from "@/services/api/action-result";
import { fetchNotifications, markNotificationsRead, markNotificationsUnread } from "./api";
import type { ActionResult, MarkResult, PollResult } from "./types";

const LOAD_ERROR = "Impossible de charger les notifications. Réessayez dans un instant.";
const MARK_ERROR = "Impossible de mettre à jour les notifications. Réessayez dans un instant.";

/** Sondage périodique : compteur et dernières notifications non lues. */
export async function pollNotificationsAction(): Promise<ActionResult<PollResult>> {
  return runAction("notifications", LOAD_ERROR, async () => {
    const list = await fetchNotifications({ filter: "unread", limit: 5 });
    return {
      unreadCount: list.unreadCount,
      latest: list.items.map(({ id, type, severity, title, body }) => ({
        id,
        type,
        severity,
        title,
        body,
      })),
    };
  });
}

export async function loadNotificationsAction(options: {
  filter: "all" | "unread";
  cursor?: string | undefined;
}): Promise<ActionResult<NotificationList>> {
  return runAction("notifications", LOAD_ERROR, () => fetchNotifications(options));
}

export async function markReadAction(ids: string[]): Promise<ActionResult<MarkResult>> {
  return runAction("notifications", MARK_ERROR, () => markNotificationsRead({ ids }));
}

export async function markUnreadAction(ids: string[]): Promise<ActionResult<MarkResult>> {
  return runAction("notifications", MARK_ERROR, () => markNotificationsUnread(ids));
}

export async function markAllReadAction(): Promise<ActionResult<MarkResult>> {
  return runAction("notifications", MARK_ERROR, () => markNotificationsRead({ all: true }));
}
