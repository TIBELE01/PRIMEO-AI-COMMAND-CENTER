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
      <div className="-mx-1 overflow-x-auto px-1">
        <div
          role="tablist"
          aria-label={label}
          onKeyDown={onKeyDown}
          className="flex min-w-max gap-1 border-b border-line"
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
                  "-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                  isSelected
                    ? "border-brand text-brand-ink"
                    : "border-transparent text-muted hover:border-line-strong hover:text-ink",
                )}
              >
                {item.label}
                {item.count !== undefined ? (
                  <span className="rounded-full bg-surface-muted px-1.5 text-xs font-semibold text-muted tabular">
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
