"use server";

import { fetchNotifications, markNotificationsRead, markNotificationsUnread } from "./api";
import type { ActionResult, MarkResult, PollResult } from "./types";
import type { NotificationList } from "@primeo/shared";

const LOAD_ERROR = "Impossible de charger les notifications. Réessayez dans un instant.";
const MARK_ERROR = "Impossible de mettre à jour les notifications. Réessayez dans un instant.";

/** Une erreur n'est jamais avalée : journalisée côté serveur, message clair côté utilisateur. */
function failure<T>(message: string, error: unknown): ActionResult<T> {
  console.error("[notifications] échec d'une action serveur", {
    message: error instanceof Error ? error.message : String(error),
  });
  return { ok: false, message };
}

/** Sondage périodique : compteur et dernières notifications non lues. */
export async function pollNotificationsAction(): Promise<ActionResult<PollResult>> {
  try {
    const list = await fetchNotifications({ filter: "unread", limit: 5 });
    return {
      ok: true,
      data: {
        unreadCount: list.unreadCount,
        latest: list.items.map(({ id, severity, title, body }) => ({ id, severity, title, body })),
      },
    };
  } catch (error) {
    return failure(LOAD_ERROR, error);
  }
}

export async function loadNotificationsAction(options: {
  filter: "all" | "unread";
  cursor?: string | undefined;
}): Promise<ActionResult<NotificationList>> {
  try {
    return { ok: true, data: await fetchNotifications(options) };
  } catch (error) {
    return failure(LOAD_ERROR, error);
  }
}

export async function markReadAction(ids: string[]): Promise<ActionResult<MarkResult>> {
  try {
    return { ok: true, data: await markNotificationsRead({ ids }) };
  } catch (error) {
    return failure(MARK_ERROR, error);
  }
}

export async function markUnreadAction(ids: string[]): Promise<ActionResult<MarkResult>> {
  try {
    return { ok: true, data: await markNotificationsUnread(ids) };
  } catch (error) {
    return failure(MARK_ERROR, error);
  }
}

export async function markAllReadAction(): Promise<ActionResult<MarkResult>> {
  try {
    return { ok: true, data: await markNotificationsRead({ all: true }) };
  } catch (error) {
    return failure(MARK_ERROR, error);
  }
}
