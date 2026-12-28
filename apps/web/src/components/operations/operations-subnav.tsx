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
    <nav aria-label="Espaces du module Opérations" className="no-scrollbar overflow-x-auto py-0.5">
      <ul className="flex w-max min-w-full items-center gap-1 rounded-full bg-surface-muted p-1">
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
                  "inline-flex min-h-11 w-full items-center justify-center sm:min-h-9 rounded-full px-4 py-2 text-xs font-semibold whitespace-nowrap transition duration-200",
                  active
                    ? "bg-[#a9ddf0] font-bold text-[#142a3e]"
                    : "text-muted hover:bg-white/60 hover:text-ink",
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
