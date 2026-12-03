import { Alert, buttonClasses, Card, EmptyState, PageHeader, cx } from "@primeo/ui";
import type { NotificationList as NotificationListData } from "@primeo/shared";
import Link from "next/link";
import { NotificationList } from "@/components/notifications/notification-list";
import { moduleMetadata } from "@/config/modules";
import {
  loadNotificationsAction,
  markAllReadAction,
  markReadAction,
  markUnreadAction,
} from "@/services/notifications/actions";
import { fetchNotifications } from "@/services/notifications/api";

export const metadata = moduleMetadata("notifications");

const FILTERS = [
  { id: "all", label: "Toutes", href: "/notifications" },
  { id: "unread", label: "Non lues", href: "/notifications?filter=unread" },
] as const;

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filter = params.filter === "unread" ? "unread" : "all";

  let list: NotificationListData | null = null;
  try {
    list = await fetchNotifications({ filter });
  } catch (error) {
    // Jamais silencieux : journalisé, et la page affiche un état d'erreur clair.
    console.error("[notifications] chargement de la page impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Centre de notifications"
        title="Notifications"
        description="Les événements importants qui demandent votre attention."
      />

      <nav aria-label="Filtrer les notifications" className="flex gap-2">
        {FILTERS.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            aria-current={filter === item.id ? "page" : undefined}
            className={cx(
              "rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
              filter === item.id
                ? "border-brand bg-brand-soft text-brand-ink"
                : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <Card>
        {list ? (
          <NotificationList
            key={filter}
            initialItems={list.items}
            initialNextCursor={list.nextCursor}
            filter={filter}
            load={loadNotificationsAction}
            markRead={markReadAction}
            markUnread={markUnreadAction}
            markAllRead={markAllReadAction}
          />
        ) : (
          <EmptyState
            icon="alert"
            tone="danger"
            title="Chargement impossible"
            description="Les notifications n'ont pas pu être chargées. Réessayez dans un instant."
            actions={
              <Link href="/notifications" className={buttonClasses({ variant: "secondary" })}>
                Réessayer
              </Link>
            }
          />
        )}
      </Card>

      <Alert tone="info">
        Les alertes critiques s’affichent aussi immédiatement à l’écran, quelle que soit la page
        ouverte.
      </Alert>
    </div>
  );
}
