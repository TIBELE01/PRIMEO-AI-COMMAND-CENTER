"use client";

import type { PermissionCode } from "@primeo/shared";
import { cx } from "@primeo/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

export interface SettingsSection {
  href: string;
  label: string;
  /** Permission requise pour voir la section (absente : section personnelle, pour tous). */
  permission?: PermissionCode;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { href: "/settings", label: "Profil" },
  { href: "/settings/display", label: "Affichage" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/security", label: "Sécurité" },
  { href: "/settings/access", label: "Accès", permission: "users.read" },
  { href: "/settings/configuration", label: "Configuration", permission: "settings.read" },
];

/** Sections visibles pour un jeu de permissions (la base applique de toute façon les droits). */
export function visibleSections(permissions: readonly string[]): SettingsSection[] {
  return SETTINGS_SECTIONS.filter(
    (section) => !section.permission || permissions.includes(section.permission),
  );
}

/** Sous-navigation des paramètres (la page courante est annoncée aux lecteurs d'écran). */
export function SettingsNav({ sections = visibleSections([]) }: { sections?: SettingsSection[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections des paramètres" className="flex flex-wrap gap-2">
      {sections.map((item) => {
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
