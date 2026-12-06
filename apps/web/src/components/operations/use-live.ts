"use client";

import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/services/api/action-result";

/**
 * Interrogation régulière d'une action serveur pour un suivi « en direct » : s'arrête quand l'onglet est
 * masqué, reprend à son retour, et ne cumule jamais deux requêtes. Conserve la dernière donnée valide.
 * `fetcher` doit être stable entre deux rendus ; changez `key` pour relancer l'interrogation (filtres).
 */
export function useLive<T>(
  initial: T,
  fetcher: () => Promise<ActionResult<T>>,
  intervalMs: number,
  key = "",
): { data: T; stale: boolean; refresh: () => void } {
  const [data, setData] = useState<T>(initial);
  const [stale, setStale] = useState(false);
  const [tick, setTick] = useState(0);
  const first = useRef(true);

  useEffect(() => {
    let cancelled = false;
    let busy = false;
    const poll = (): void => {
      if (busy || cancelled || document.visibilityState !== "visible") return;
      busy = true;
      fetcher()
        .then((result) => {
          if (cancelled) return;
          if (result.ok) {
            setData(result.data);
            setStale(false);
          } else setStale(true);
        })
        .catch(() => {
          if (!cancelled) setStale(true);
        })
        .finally(() => {
          busy = false;
        });
    };
    const timer = setInterval(poll, intervalMs);
    document.addEventListener("visibilitychange", poll);
    // La première exécution part des données du serveur ; ensuite, un changement de filtre actualise tout de suite.
    if (first.current) first.current = false;
    else poll();
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
    // `fetcher` est relu à chaque changement de `key`/`tick` ; l'intervalle n'est pas recréé à chaque rendu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, key, tick]);

  return { data, stale, refresh: () => setTick((value) => value + 1) };
}
