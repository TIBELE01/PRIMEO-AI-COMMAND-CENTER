import type { PermissionCode } from "@primeo/shared";

/** Définition des sections (module serveur/partagé : utilisable aussi bien côté serveur que client). */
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
  { href: "/settings/voice", label: "Voix & Studio", permission: "secrets.manage" },
];

/** Sections visibles pour un jeu de permissions (la base applique de toute façon les droits). */
export function visibleSections(permissions: readonly string[]): SettingsSection[] {
  return SETTINGS_SECTIONS.filter(
    (section) => !section.permission || permissions.includes(section.permission),
  );
}
