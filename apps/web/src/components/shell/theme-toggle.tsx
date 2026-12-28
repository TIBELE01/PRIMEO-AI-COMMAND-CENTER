"use client";

import { cx, Icon, useToast } from "@primeo/ui";
import { useState, useSyncExternalStore, useTransition } from "react";
import { usePreferences } from "@/components/preferences-provider";
import { savePreferencesAction } from "@/services/profile/actions";

/** Thème réellement affiché : le choix enregistré, ou celui du système si « Automatique ». */
function effectiveTheme(choice: string): "light" | "dark" {
  if (choice === "light" || choice === "dark") return choice;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Switch pilule bleu nuit façon « Inventory Management » (piste #1B3B4F, icône lune/soleil
 * outline dans un curseur arrondi), dans la barre supérieure. Le choix est appliqué aussitôt
 * puis enregistré dans les préférences ; « Automatique » reste dans Paramètres › Affichage.
 */
export function ThemeToggle() {
  const { theme } = usePreferences();
  const { toast } = useToast();
  const [override, setOverride] = useState<"light" | "dark" | null>(null);
  const [, startTransition] = useTransition();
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

  const isDark = current === "dark";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      onClick={toggle}
      aria-label={isDark ? "Passer en mode clair" : "Passer en mode sombre"}
      title={isDark ? "Mode clair" : "Mode sombre"}
      className="inline-flex h-11 w-[62px] shrink-0 items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <span className="flex h-8 w-full items-center rounded-full bg-[#1b3b4f] px-1 shadow-xs">
        <span
          className={cx(
            "flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-white transition-transform duration-200",
            isDark ? "translate-x-[26px]" : "translate-x-0",
          )}
        >
          <Icon name={isDark ? "moon" : "sun"} className="h-3.5 w-3.5" />
        </span>
      </span>
    </button>
  );
}
