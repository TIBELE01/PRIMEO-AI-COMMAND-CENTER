"use client";

import { Badge, cx } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/missions", label: "Missions", exact: true },
  { href: "/missions/validation", label: "Validation" },
  { href: "/missions/templates", label: "Modèles" },
  { href: "/missions/recurring", label: "Récurrentes" },
  { href: "/missions/analytics", label: "Analytique" },
] as const;

/** Navigation entre les espaces du module Missions (liste, validation, modèles, récurrence, analytique). */
export function MissionSubnav({ pendingDeliveries = 0 }: { pendingDeliveries?: number }) {
  const pathname = usePathname() ?? "";
  return (
    <nav
      aria-label="Espaces du module Missions"
      className="no-scrollbar -mx-1 overflow-x-auto px-1"
    >
      <ul className="flex w-max min-w-full gap-1 rounded-2xl border border-line/70 bg-surface p-1 shadow-card">
        {ITEMS.map((item) => {
          const active =
            "exact" in item && item.exact
              ? pathname === item.href ||
                /^\/missions\/(?!validation|templates|recurring|analytics)/.test(pathname)
              : pathname.startsWith(item.href);
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[13px] font-medium whitespace-nowrap transition",
                  active
                    ? "bg-brand-soft font-semibold text-brand-ink"
                    : "text-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                {item.label}
                {item.href === "/missions/validation" && pendingDeliveries > 0 ? (
                  <Badge tone="warning">{pendingDeliveries}</Badge>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
