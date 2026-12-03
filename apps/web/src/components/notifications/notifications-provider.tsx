"use client";

import { useToast, type ToastTone } from "@primeo/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { NotificationType } from "@primeo/shared";
import type { ActionResult, PollResult } from "@/services/notifications/types";

/** Intervalle de sondage par défaut. */
export const POLL_INTERVAL_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const MAX_KNOWN_IDS = 500;

interface NotificationsState {
  /** Nombre de notifications non lues ; null tant qu'il est inconnu (API injoignable). */
  unreadCount: number | null;
  setUnreadCount: (count: number) => void;
  adjustUnreadCount: (delta: number) => void;
}

const NotificationsContext = createContext<NotificationsState | null>(null);

export function useNotificationsState(): NotificationsState {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error(
      "useNotificationsState doit être utilisé à l'intérieur d'un <NotificationsProvider>.",
    );
  }
  return context;
}

const TONES: Record<PollResult["latest"][number]["severity"], ToastTone> = {
  info: "info",
  warning: "warning",
  critical: "danger",
};

function truncate(text: string | null, max = 140): string | undefined {
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Compteur de notifications non lues, partagé par la navigation et la page des notifications.
 *
 * Sondage périodique (toutes les 30 s, suspendu quand l'onglet est masqué, immédiat au retour,
 * délai doublé en cas d'échecs). Une notification qui apparaît pendant la session déclenche un
 * toast ; celles déjà présentes au chargement n'en déclenchent pas.
 */
export function NotificationsProvider({
  initialUnreadCount,
  poll,
  intervalMs = POLL_INTERVAL_MS,
  toastPreferences,
  children,
}: {
  initialUnreadCount: number | null;
  poll: () => Promise<ActionResult<PollResult>>;
  intervalMs?: number;
  /** Types de notification dont la bulle est désactivée (false). Les alertes critiques s'affichent toujours. */
  toastPreferences?: Partial<Record<NotificationType, boolean>>;
  children: ReactNode;
}) {
  const { toast } = useToast();
  const [unreadCount, setCount] = useState<number | null>(initialUnreadCount);
  const known = useRef<Set<string> | null>(null);
  const failures = useRef(0);
  const preferences = useRef(toastPreferences);
  useEffect(() => {
    preferences.current = toastPreferences;
  }, [toastPreferences]);

  const setUnreadCount = useCallback((count: number) => setCount(Math.max(0, count)), []);
  const adjustUnreadCount = useCallback(
    (delta: number) =>
      setCount((current) => (current === null ? current : Math.max(0, current + delta))),
    [],
  );

  const pollOnce = useCallback(async () => {
    let result: ActionResult<PollResult>;
    try {
      result = await poll();
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    if (!result.ok) {
      failures.current += 1;
      console.warn("[notifications] sondage en échec", { consecutiveFailures: failures.current });
      return;
    }
    failures.current = 0;
    setCount(result.data.unreadCount);

    const latest = result.data.latest;
    if (known.current === null) {
      // Premier sondage : état de départ, aucune notification n'est « nouvelle ».
      known.current = new Set(latest.map((item) => item.id));
      return;
    }
    const seen = known.current;
    for (const item of [...latest].reverse()) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      // Le choix de ne pas voir une bulle ne masque jamais une alerte critique ; la notification
      // reste, dans tous les cas, enregistrée dans le centre.
      if (item.severity !== "critical" && preferences.current?.[item.type] === false) continue;
      const description = truncate(item.body);
      toast({
        title: item.title,
        tone: TONES[item.severity] ?? "info",
        ...(description ? { description } : {}),
        // Une alerte critique reste affichée jusqu'à fermeture.
        ...(item.severity === "critical" ? { duration: 0 } : {}),
      });
    }
    if (seen.size > MAX_KNOWN_IDS) {
      known.current = new Set([...seen].slice(-MAX_KNOWN_IDS));
    }
  }, [poll, toast]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      if (cancelled) return;
      const delay = Math.min(intervalMs * 2 ** Math.min(failures.current, 4), MAX_BACKOFF_MS);
      timer = setTimeout(() => void tick(), delay);
    };
    const tick = async () => {
      if (!document.hidden) await pollOnce();
      schedule();
    };
    const onVisibilityChange = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      void tick();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pollOnce, intervalMs]);

  const value = useMemo(
    () => ({ unreadCount, setUnreadCount, adjustUnreadCount }),
    [unreadCount, setUnreadCount, adjustUnreadCount],
  );
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
