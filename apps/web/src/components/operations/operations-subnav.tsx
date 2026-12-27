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
      <ul className="flex w-max min-w-full gap-1 rounded-2xl border border-line/60 bg-surface p-1.5 shadow-card">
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
                  "inline-flex min-h-10 w-full items-center justify-center rounded-xl px-3.5 py-2 text-[13px] font-medium whitespace-nowrap transition duration-200",
                  active
                    ? "bg-gradient-to-r from-[#0055ff] to-[#2f7bff] font-semibold text-white shadow-brand"
                    : "text-muted hover:bg-brand-soft/70 hover:text-brand-ink",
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
