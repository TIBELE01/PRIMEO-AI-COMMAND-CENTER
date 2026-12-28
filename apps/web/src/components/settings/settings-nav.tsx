"use client";

import { cx } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { visibleSections, type SettingsSection } from "./sections";

/** Sous-navigation des paramètres (la page courante est annoncée aux lecteurs d'écran). */
export function SettingsNav({ sections = visibleSections([]) }: { sections?: SettingsSection[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Sections des paramètres"
      className="flex flex-wrap gap-1.5 rounded-full bg-surface-muted p-1 sm:inline-flex sm:w-fit"
    >
      {sections.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "inline-flex min-h-11 items-center rounded-full px-3.5 py-1.5 text-xs font-semibold transition sm:min-h-9",
              active
                ? "bg-[#a9ddf0] font-bold text-[#142a3e]"
                : "text-muted hover:bg-white/60 hover:text-ink",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
