"use client";

import { DEFAULT_TIME_ZONE, parsePreferences, type Preferences } from "@primeo/shared";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { THEME_COOKIE, themeAttribute } from "@/services/profile/theme";

const PreferencesContext = createContext<Preferences | null>(null);

/**
 * Préférences de la personne connectée, disponibles pour tous les composants clients.
 * Applique aussi le thème (et le mémorise dans un cookie, pour les prochains chargements :
 * sur un nouvel appareil, le choix enregistré est ainsi retrouvé après la première page).
 */
export function PreferencesProvider({
  preferences,
  children,
}: {
  preferences: Preferences;
  children: ReactNode;
}) {
  const { theme } = preferences;
  useEffect(() => {
    const attribute = themeAttribute(theme);
    if (attribute) document.documentElement.setAttribute("data-theme", attribute);
    else document.documentElement.removeAttribute("data-theme");
    document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
  }, [theme]);

  return <PreferencesContext.Provider value={preferences}>{children}</PreferencesContext.Provider>;
}

/** Hors fournisseur (tests, pages publiques), des valeurs par défaut sûres sont renvoyées. */
export function usePreferences(): Preferences {
  return useContext(PreferencesContext) ?? parsePreferences({ timeZone: DEFAULT_TIME_ZONE });
}
