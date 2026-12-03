import type { Theme } from "@primeo/shared";

/** Cookie qui mémorise le thème pour l'appliquer dès le premier rendu (aucun flash de couleur). */
export const THEME_COOKIE = "primeo-theme";

/** `system` n'impose rien : le navigateur suit alors le thème du système. */
export function themeAttribute(theme: string | undefined): "light" | "dark" | undefined {
  return theme === "light" || theme === "dark" ? theme : undefined;
}

export type { Theme };
