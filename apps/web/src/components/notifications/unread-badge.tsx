"use client";

import { cx } from "@primeo/ui";
import { useNotificationsState } from "./notifications-provider";

/** Pastille du nombre de non lues (masquée à zéro). Décorative : le libellé est porté par le parent. */
export function UnreadBadge({ className }: { className?: string }) {
  const { unreadCount } = useNotificationsState();
  if (!unreadCount) return null;
  return (
    <span
      aria-hidden
      data-testid="unread-badge"
      className={cx(
        "tabular inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#d41313] px-1.5 text-[11px] font-semibold leading-none text-white",
        className,
      )}
    >
      {unreadCount > 99 ? "99+" : unreadCount}
    </span>
  );
}
