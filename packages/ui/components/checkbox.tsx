import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "../utilities";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  description?: string | undefined;
  error?: string | undefined;
}

/** Case à cocher native avec libellé cliquable et description optionnelle. */
export function Checkbox({ label, description, error, id, className, ...props }: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy = [
    description ? `${inputId}-description` : null,
    error ? `${inputId}-error` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-3">
        <input
          {...props}
          id={inputId}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className={cx(
            "mt-0.5 h-[18px] w-[18px] shrink-0 cursor-pointer rounded-sm border-line-strong accent-brand",
            "disabled:cursor-not-allowed disabled:opacity-55",
            className,
          )}
        />
        <div className="flex flex-col gap-0.5">
          <label htmlFor={inputId} className="cursor-pointer text-sm font-medium text-ink">
            {label}
          </label>
          {description ? (
            <p id={`${inputId}-description`} className="text-xs leading-relaxed text-subtle">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {error ? (
        <p id={`${inputId}-error`} className="pl-[30px] text-xs font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}
