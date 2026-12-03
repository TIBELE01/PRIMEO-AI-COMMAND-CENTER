"use client";

import { cx } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

export const SETTINGS_SECTIONS = [
  { href: "/settings", label: "Profil" },
  { href: "/settings/display", label: "Affichage" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/security", label: "Sécurité" },
] as const;

/** Sous-navigation des paramètres (la page courante est annoncée aux lecteurs d'écran). */
export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections des paramètres" className="flex flex-wrap gap-2">
      {SETTINGS_SECTIONS.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
              active
                ? "border-brand bg-brand-soft text-brand-ink"
                : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
