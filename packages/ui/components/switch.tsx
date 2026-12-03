"use client";

import { useId, useState } from "react";
import { cx } from "../utilities";

export interface SwitchProps {
  label: string;
  description?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Si renseigné, la valeur ("true" / "false") est envoyée avec le formulaire. */
  name?: string;
}

/** Interrupteur (rôle `switch`) : active ou désactive immédiatement un réglage. */
export function Switch({
  label,
  description,
  checked,
  defaultChecked = false,
  onCheckedChange,
  disabled,
  name,
}: SwitchProps) {
  const id = useId();
  const [internal, setInternal] = useState(defaultChecked);
  const isControlled = checked !== undefined;
  const value = isControlled ? checked : internal;

  function toggle() {
    const next = !value;
    if (!isControlled) setInternal(next);
    onCheckedChange?.(next);
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <span id={`${id}-label`} className="text-sm font-medium text-ink">
          {label}
        </span>
        {description ? (
          <span id={`${id}-description`} className="text-xs leading-relaxed text-subtle">
            {description}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-description` : undefined}
        disabled={disabled}
        onClick={toggle}
        className={cx(
          "relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition duration-200",
          "disabled:cursor-not-allowed disabled:opacity-55",
          value ? "bg-brand" : "bg-line-strong",
        )}
      >
        <span
          aria-hidden
          className={cx(
            "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition duration-200",
            value ? "translate-x-[22px]" : "translate-x-0.5",
          )}
        />
      </button>
      {name ? <input type="hidden" name={name} value={String(value)} /> : null}
    </div>
  );
}
