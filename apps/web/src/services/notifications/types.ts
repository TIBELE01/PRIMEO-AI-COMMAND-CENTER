import type { NotificationList } from "@primeo/shared";

export type { ActionResult } from "@/services/api/action-result";
import type { ActionResult } from "@/services/api/action-result";

export interface MarkResult {
  updated: number;
  unreadCount: number;
}

/** Actions serveur utilisées par les composants clients (injectables dans les tests). */
export interface NotificationActions {
  load(options: {
    filter: "all" | "unread";
    cursor?: string | undefined;
  }): Promise<ActionResult<NotificationList>>;
  markRead(ids: string[]): Promise<ActionResult<MarkResult>>;
  markUnread(ids: string[]): Promise<ActionResult<MarkResult>>;
  markAllRead(): Promise<ActionResult<MarkResult>>;
}

/** Réponse du sondage : compteur et dernières notifications non lues (pour les toasts). */
export type PollResult = Pick<NotificationList, "unreadCount"> & {
  latest: Array<{
    id: string;
    severity: "info" | "warning" | "critical";
    title: string;
    body: string | null;
  }>;
};
