"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "../utilities";

export interface TabItem {
  id: string;
  label: string;
  content: ReactNode;
  /** Compteur affiché à côté du libellé (ex. validations en attente). */
  count?: number;
  disabled?: boolean;
}

export interface TabsProps {
  /** Libellé de la liste d'onglets, annoncé par les lecteurs d'écran. */
  label: string;
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (id: string) => void;
}

/**
 * Onglets accessibles (motif WAI-ARIA) : flèches gauche/droite, Début et Fin ; la liste défile
 * horizontalement sur petit écran.
 */
export function Tabs({ label, items, value, defaultValue, onValueChange }: TabsProps) {
  const baseId = useId();
  const [internal, setInternal] = useState(
    defaultValue ?? items.find((item) => !item.disabled)?.id,
  );
  const selected = value ?? internal;
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function select(id: string) {
    if (value === undefined) setInternal(id);
    onValueChange?.(id);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const enabled = items.filter((item) => !item.disabled);
    const index = enabled.findIndex((item) => item.id === selected);
    let target: TabItem | undefined;
    if (event.key === "ArrowRight") target = enabled[(index + 1) % enabled.length];
    else if (event.key === "ArrowLeft")
      target = enabled[(index - 1 + enabled.length) % enabled.length];
    else if (event.key === "Home") target = enabled[0];
    else if (event.key === "End") target = enabled.at(-1);
    if (!target) return;
    event.preventDefault();
    select(target.id);
    tabRefs.current[target.id]?.focus();
  }

  const active = items.find((item) => item.id === selected);

  return (
    <div className="flex flex-col gap-4">
      <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
        <div
          role="tablist"
          aria-label={label}
          onKeyDown={onKeyDown}
          className="flex w-max min-w-full gap-1 rounded-[1.4rem] border border-line/40 bg-surface/85 p-1.5 shadow-card backdrop-blur"
        >
          {items.map((item) => {
            const isSelected = item.id === selected;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  tabRefs.current[item.id] = node;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${item.id}`}
                aria-selected={isSelected}
                aria-controls={`${baseId}-panel-${item.id}`}
                tabIndex={isSelected ? 0 : -1}
                disabled={item.disabled}
                onClick={() => select(item.id)}
                className={cx(
                  "inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-medium whitespace-nowrap transition duration-200",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                  isSelected
                    ? "bg-gradient-to-r from-[#0055ff] to-[#2f7bff] font-semibold text-white shadow-brand"
                    : "text-muted hover:bg-brand-soft/70 hover:text-brand-ink",
                )}
              >
                {item.label}
                {item.count !== undefined ? (
                  <span
                    className={cx(
                      "tabular rounded-full px-1.5 text-[11px] font-semibold",
                      isSelected ? "bg-white/20 text-white" : "bg-surface-muted text-muted",
                    )}
                  >
                    {item.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
      {active ? (
        <div
          role="tabpanel"
          id={`${baseId}-panel-${active.id}`}
          aria-labelledby={`${baseId}-tab-${active.id}`}
          tabIndex={0}
          className="rounded-md focus-visible:outline-offset-4"
        >
          {active.content}
        </div>
      ) : null}
    </div>
  );
}
