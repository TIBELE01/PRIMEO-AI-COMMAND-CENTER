"use client";

import { Icon } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useNotificationsState } from "./notifications-provider";
import { UnreadBadge } from "./unread-badge";

/** Cloche de la barre supérieure : accès au centre de notifications avec indicateur de non-lues. */
export function NotificationBell() {
  const { unreadCount } = useNotificationsState();
  const pathname = usePathname();
  const label = unreadCount
    ? `Notifications, ${unreadCount} non ${unreadCount > 1 ? "lues" : "lue"}`
    : "Notifications";

  return (
    <Link
      href="/notifications"
      aria-label={label}
      aria-current={pathname === "/notifications" ? "page" : undefined}
      className="relative inline-flex h-11 w-11 items-center justify-center rounded-full border border-line/60 bg-surface/80 text-muted shadow-xs backdrop-blur transition hover:border-brand/30 hover:text-brand-ink hover:shadow-card"
    >
      <Icon name="bell" className="h-5 w-5" />
      <UnreadBadge className="absolute -top-0.5 -right-0.5" />
    </Link>
  );
}
