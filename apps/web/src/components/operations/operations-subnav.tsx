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
    <nav aria-label="Espaces du module Opérations" className="-mx-1 overflow-x-auto px-1">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {ITEMS.map((item) => {
          const active =
            "exact" in item && item.exact
              ? pathname === item.href ||
                /^\/operations\/(?!scheduler|agents|tools|tool-log|knowledge|costs|policies)/.test(
                  pathname,
                )
              : pathname.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "-mb-px inline-flex items-center border-b-2 px-3 py-2 text-sm font-medium transition",
                  active
                    ? "border-brand text-ink"
                    : "border-transparent text-muted hover:border-line-strong hover:text-ink",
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
