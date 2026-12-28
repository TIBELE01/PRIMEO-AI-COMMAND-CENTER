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
    <nav aria-label="Espaces du module Missions" className="no-scrollbar overflow-x-auto py-0.5">
      <ul className="flex w-max min-w-full items-center gap-1 rounded-full bg-surface-muted p-1">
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
                  "inline-flex min-h-11 w-full items-center justify-center sm:min-h-9 gap-1.5 rounded-full px-4 py-2 text-xs font-semibold whitespace-nowrap transition duration-200",
                  active
                    ? "bg-[#a9ddf0] font-bold text-[#142a3e]"
                    : "text-muted hover:bg-white/60 hover:text-ink",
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
