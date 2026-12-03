"use client";

import type { Notification, NotificationSeverity } from "@primeo/shared";
import { NOTIFICATION_TYPE_LABELS } from "@primeo/shared";
import { Badge, Button, cx, EmptyState, Icon, useToast, type Tone } from "@primeo/ui";
import Link from "next/link";
import { useState } from "react";
import type { NotificationActions } from "@/services/notifications/types";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";
import { usePreferences } from "@/components/preferences-provider";
import { useNotificationsState } from "./notifications-provider";

const SEVERITY: Record<
  NotificationSeverity,
  { tone: Tone; circle: string; icon: "info" | "alert" }
> = {
  info: { tone: "brand", circle: "bg-brand-soft text-brand-ink", icon: "info" },
  warning: { tone: "warning", circle: "bg-warning-soft text-warning-ink", icon: "alert" },
  critical: { tone: "danger", circle: "bg-danger-soft text-danger-ink", icon: "alert" },
};

export interface NotificationListProps extends NotificationActions {
  initialItems: Notification[];
  initialNextCursor: string | null;
  filter: "all" | "unread";
}

/** Liste des notifications : marquage lu / non lu, tout marquer comme lu, chargement progressif. */
export function NotificationList({
  initialItems,
  initialNextCursor,
  filter,
  load,
  markRead,
  markUnread,
  markAllRead,
}: NotificationListProps) {
  const { unreadCount, setUnreadCount, adjustUnreadCount } = useNotificationsState();
  const { toast } = useToast();
  const { timeZone } = usePreferences();
  const [items, setItems] = useState(initialItems);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const setReadState = (ids: string[], readAt: string | null) =>
    setItems((list) => list.map((item) => (ids.includes(item.id) ? { ...item, readAt } : item)));

  /** Change l'état d'une notification tout de suite (optimiste), annule et prévient en cas d'échec. */
  async function changeReadState(item: Notification, read: boolean, announce: boolean) {
    const previous = item.readAt;
    if ((previous !== null) === read) return;
    setReadState([item.id], read ? new Date().toISOString() : null);
    adjustUnreadCount(read ? -1 : 1);

    const result = await (read ? markRead : markUnread)([item.id]);
    if (result.ok) {
      setUnreadCount(result.data.unreadCount);
      return;
    }
    setReadState([item.id], previous);
    adjustUnreadCount(read ? 1 : -1);
    if (announce)
      toast({ title: "Action impossible", description: result.message, tone: "danger" });
  }

  async function onMarkAll() {
    const snapshot = items;
    const previousCount = unreadCount;
    setMarkingAll(true);
    setItems((list) =>
      list.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })),
    );
    setUnreadCount(0);

    const result = await markAllRead();
    setMarkingAll(false);
    if (result.ok) {
      setUnreadCount(result.data.unreadCount);
      toast({
        title: "Notifications lues",
        description: "Toutes vos notifications sont marquées comme lues.",
        tone: "success",
      });
      return;
    }
    setItems(snapshot);
    if (previousCount !== null) setUnreadCount(previousCount);
    toast({ title: "Action impossible", description: result.message, tone: "danger" });
  }

  async function onLoadMore() {
    if (!nextCursor) return;
    setLoadingMore(true);
    const result = await load({ filter, cursor: nextCursor });
    setLoadingMore(false);
    if (!result.ok) {
      toast({ title: "Chargement impossible", description: result.message, tone: "danger" });
      return;
    }
    setItems((list) => [
      ...list,
      ...result.data.items.filter((item) => !list.some((existing) => existing.id === item.id)),
    ]);
    setNextCursor(result.data.nextCursor);
    setUnreadCount(result.data.unreadCount);
  }

  const hasUnread = items.some((item) => item.readAt === null);

  if (items.length === 0) {
    return (
      <EmptyState
        icon="bell"
        title={filter === "unread" ? "Aucune notification non lue" : "Aucune notification"}
        description={
          filter === "unread"
            ? "Vous êtes à jour."
            : "Les événements importants (validations à traiter, alertes, rapports) apparaîtront ici."
        }
      />
    );
  }

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <p aria-live="polite" className="text-sm text-muted">
          {unreadCount ? (
            <>
              <span className="tabular font-semibold text-ink">{unreadCount}</span> non{" "}
              {unreadCount > 1 ? "lues" : "lue"}
            </>
          ) : (
            "Tout est lu"
          )}
        </p>
        <Button
          variant="secondary"
          size="sm"
          onClick={onMarkAll}
          loading={markingAll}
          disabled={!hasUnread && !unreadCount}
        >
          Tout marquer comme lu
        </Button>
      </div>

      <ul className="divide-y divide-line">
        {items.map((item) => {
          const unread = item.readAt === null;
          const severity = SEVERITY[item.severity];
          return (
            <li key={item.id} className={cx(unread && "bg-brand-soft/40")}>
              <div className="flex gap-3 px-5 py-4">
                <span
                  aria-hidden
                  className={cx(
                    "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                    severity.circle,
                  )}
                >
                  <Icon name={severity.icon} className="h-[18px] w-[18px]" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {unread ? <span className="sr-only">Non lue.</span> : null}
                    {unread ? (
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-brand" />
                    ) : null}
                    <p className={cx("text-sm text-ink", unread ? "font-semibold" : "font-medium")}>
                      {item.title}
                    </p>
                    <Badge tone={severity.tone}>{NOTIFICATION_TYPE_LABELS[item.type]}</Badge>
                  </div>
                  {item.body ? (
                    <p className="text-sm leading-relaxed text-muted">{item.body}</p>
                  ) : null}
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle">
                    <time
                      dateTime={item.createdAt}
                      title={formatFullDate(item.createdAt, timeZone)}
                      suppressHydrationWarning
                    >
                      {formatRelativeTime(item.createdAt)}
                    </time>
                    {item.linkPath ? (
                      <Link
                        href={item.linkPath}
                        onClick={() => void changeReadState(item, true, false)}
                        className="font-medium text-brand-ink hover:underline"
                      >
                        Ouvrir
                        <span className="sr-only"> : {item.title}</span>
                      </Link>
                    ) : null}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0 self-start"
                  onClick={() => void changeReadState(item, unread, true)}
                  aria-label={`Marquer « ${item.title} » comme ${unread ? "lue" : "non lue"}`}
                >
                  {unread ? "Marquer comme lue" : "Marquer comme non lue"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {nextCursor ? (
        <div className="flex justify-center border-t border-line px-5 py-4">
          <Button variant="secondary" onClick={onLoadMore} loading={loadingMore}>
            Charger plus
          </Button>
        </div>
      ) : null}
    </div>
  );
}
