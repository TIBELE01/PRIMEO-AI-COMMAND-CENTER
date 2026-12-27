"use client";

import { Icon, useToast } from "@primeo/ui";
import { useState, useSyncExternalStore, useTransition } from "react";
import { usePreferences } from "@/components/preferences-provider";
import { savePreferencesAction } from "@/services/profile/actions";

/** Thème réellement affiché : le choix enregistré, ou celui du système si « Automatique ». */
function effectiveTheme(choice: string): "light" | "dark" {
  if (choice === "light" || choice === "dark") return choice;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Bascule rapide clair / sombre dans la barre supérieure. Le choix est appliqué aussitôt,
 * puis enregistré dans les préférences (il suit la personne sur ses appareils).
 * Le réglage « Automatique » reste disponible dans Paramètres › Affichage.
 */
export function ThemeToggle() {
  const { theme } = usePreferences();
  const { toast } = useToast();
  const [override, setOverride] = useState<"light" | "dark" | null>(null);
  const [, startTransition] = useTransition();
  // Avant l'hydratation, on ne connaît pas le thème du système : l'icône reste neutre côté serveur.
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const current = mounted ? (override ?? effectiveTheme(theme)) : "dark";

  function toggle() {
    const next = effectiveTheme(override ?? theme) === "dark" ? "light" : "dark";
    setOverride(next);
    document.documentElement.setAttribute("data-theme", next);
    startTransition(async () => {
      const result = await savePreferencesAction({ theme: next });
      if (!result.ok) {
        toast({ title: "Thème non enregistré", description: result.message, tone: "danger" });
      }
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={current === "dark" ? "Passer en mode clair" : "Passer en mode sombre"}
      title={current === "dark" ? "Mode clair" : "Mode sombre"}
      className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line/60 bg-surface/80 text-muted shadow-xs backdrop-blur transition hover:border-brand/30 hover:text-brand-ink hover:shadow-card"
    >
      <Icon name={current === "dark" ? "sun" : "moon"} className="h-5 w-5" />
    </button>
  );
}
