"use client";

import { cx } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { visibleSections, type SettingsSection } from "./sections";

/** Sous-navigation des paramètres (la page courante est annoncée aux lecteurs d'écran). */
export function SettingsNav({ sections = visibleSections([]) }: { sections?: SettingsSection[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections des paramètres" className="flex flex-wrap gap-1.5">
      {sections.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "inline-flex min-h-9 items-center rounded-full border px-3 py-1.5 text-[13px] font-medium transition",
              active
                ? "border-transparent bg-gradient-to-r from-[#0055ff] to-[#2f7bff] font-semibold text-white shadow-brand"
                : "border-line/70 bg-surface text-muted shadow-xs hover:border-brand/30 hover:text-brand-ink",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
