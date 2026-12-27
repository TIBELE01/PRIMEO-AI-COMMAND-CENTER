"use client";

import { cx } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/operations", label: "Traitements", exact: true },
  { href: "/operations/scheduler", label: "Planificateur" },
  { href: "/operations/agents", label: "Surveillance" },
  { href: "/operations/tools", label: "Outils par agent" },
  { href: "/operations/tool-log", label: "Journal des outils" },
  { href: "/operations/knowledge", label: "Mémoire" },
  { href: "/operations/costs", label: "Coûts IA" },
  { href: "/operations/policies", label: "Relances" },
] as const;

/** Navigation entre les espaces du module Opérations. */
export function OperationsSubnav() {
  const pathname = usePathname() ?? "";
  return (
    <nav
      aria-label="Espaces du module Opérations"
      className="no-scrollbar -mx-1 overflow-x-auto px-1"
    >
      <ul className="flex w-max min-w-full gap-1 rounded-2xl border border-line/70 bg-surface p-1 shadow-card">
        {ITEMS.map((item) => {
          const active =
            "exact" in item && item.exact
              ? pathname === item.href ||
                /^\/operations\/(?!scheduler|agents|tools|tool-log|knowledge|costs|policies)/.test(
                  pathname,
                )
              : pathname.startsWith(item.href);
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "inline-flex w-full items-center justify-center rounded-xl px-3 py-2 text-[13px] font-medium whitespace-nowrap transition",
                  active
                    ? "bg-brand-soft font-semibold text-brand-ink"
                    : "text-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
