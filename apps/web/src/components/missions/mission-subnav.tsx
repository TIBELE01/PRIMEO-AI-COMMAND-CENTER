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
    <nav aria-label="Espaces du module Missions" className="-mx-1 overflow-x-auto px-1">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {ITEMS.map((item) => {
          const active =
            "exact" in item && item.exact
              ? pathname === item.href ||
                /^\/missions\/(?!validation|templates|recurring|analytics)/.test(pathname)
              : pathname.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition",
                  active
                    ? "border-brand text-ink"
                    : "border-transparent text-muted hover:border-line-strong hover:text-ink",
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
