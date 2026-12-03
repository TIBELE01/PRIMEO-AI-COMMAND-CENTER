"use client";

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
import { cx } from "../utilities";
import { Icon } from "./icons";

export type ToastTone = "info" | "success" | "warning" | "danger";

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Durée d'affichage en millisecondes (défaut 6 000). 0 = reste jusqu'à fermeture. */
  duration?: number;
}

interface ToastEntry extends ToastOptions {
  id: number;
}

interface ToastApi {
  toast: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast doit être utilisé à l'intérieur d'un <ToastProvider>.");
  return context;
}

const bars: Record<ToastTone, string> = {
  info: "bg-brand",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

function ToastItem({ entry, onDismiss }: { entry: ToastEntry; onDismiss: () => void }) {
  const duration = entry.duration ?? 6000;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (duration === 0) return;
    const timer = setTimeout(() => dismissRef.current(), duration);
    return () => clearTimeout(timer);
  }, [duration]);

  const tone = entry.tone ?? "info";
  return (
    <li
      role={tone === "danger" ? "alert" : "status"}
      className="pointer-events-auto flex w-full gap-3 rounded-lg border border-line bg-surface p-3.5 shadow-lg"
    >
      <span aria-hidden className={cx("w-1 shrink-0 self-stretch rounded-full", bars[tone])} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm font-semibold text-ink">{entry.title}</p>
        {entry.description ? (
          <p className="text-sm leading-relaxed text-muted">{entry.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fermer la notification"
        className="h-7 w-7 shrink-0 rounded-md p-1 text-subtle transition hover:bg-surface-muted hover:text-ink"
      >
        <Icon name="close" className="h-4 w-4" />
      </button>
    </li>
  );
}

/** Notifications temporaires (confirmation, erreur). À placer une fois, près de la racine de l'application. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback(
    (id: number) => setToasts((list) => list.filter((entry) => entry.id !== id)),
    [],
  );
  const toast = useCallback((options: ToastOptions) => {
    const id = nextId.current++;
    setToasts((list) => [...list.slice(-3), { ...options, id }]);
    return id;
  }, []);
  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ol
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-end gap-2 sm:left-auto sm:w-96"
      >
        {toasts.map((entry) => (
          <ToastItem key={entry.id} entry={entry} onDismiss={() => dismiss(entry.id)} />
        ))}
      </ol>
    </ToastContext.Provider>
  );
}
