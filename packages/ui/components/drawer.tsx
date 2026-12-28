"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { cx } from "../utilities";
import { Icon } from "./icons";

/**
 * Panneau latéral fondé sur l'élément natif <dialog> (focus piégé, Échap, inertie du reste de la
 * page). Sert notamment de menu de navigation sur mobile.
 */
export function Drawer({
  open,
  onClose,
  title,
  side = "left",
  tone = "surface",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: "left" | "right";
  tone?: "surface" | "night";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cx(
        "fixed inset-y-0 m-0 h-dvh max-h-none w-[min(20rem,85vw)] max-w-none p-0 shadow-lg",
        "backdrop:bg-night-950/55 backdrop:backdrop-blur-[2px]",
        side === "left" ? "left-0 right-auto" : "right-0 left-auto",
        tone === "night"
          ? "bg-[linear-gradient(180deg,#0b2450_0%,#081b3b_46%,#06132b_100%)] text-white"
          : "bg-surface text-ink",
      )}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className={cx(
              "ml-auto inline-flex h-11 w-11 items-center justify-center rounded-xl transition",
              tone === "night"
                ? "text-blue-100/80 hover:bg-white/10 hover:text-white"
                : "text-muted hover:bg-surface-muted hover:text-ink",
            )}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </dialog>
  );
}
