"use client";

import { Icon } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useNotificationsState } from "./notifications-provider";
import { UnreadBadge } from "./unread-badge";

/** Cloche outline simple (sans bulle blanche, façon maquette) vers le centre de notifications. */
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
      className="relative inline-flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-surface-muted"
    >
      <Icon name="bell" className="h-[21px] w-[21px]" />
      <UnreadBadge className="absolute top-1.5 right-1" />
    </Link>
  );
}
