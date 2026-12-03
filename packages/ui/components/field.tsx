import { useId, type ReactNode } from "react";

export interface FieldControlProps {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
}

/**
 * Enveloppe commune des champs de formulaire : libellé, aide et erreur reliés au contrôle
 * (`aria-describedby`, `aria-invalid`). Le contrôle est fourni par `children`.
 */
export function Field({
  label,
  hint,
  error,
  id,
  required,
  children,
}: {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  id?: string | undefined;
  required?: boolean | undefined;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const describedBy = [
    error ? `${controlId}-error` : null,
    hint && !error ? `${controlId}-hint` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={controlId} className="text-sm font-medium text-ink">
        {label}
        {required ? (
          <span aria-hidden className="ml-0.5 text-danger">
            *
          </span>
        ) : null}
      </label>
      {children({
        id: controlId,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {hint && !error ? (
        <p id={`${controlId}-hint`} className="text-xs leading-relaxed text-subtle">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${controlId}-error`} className="text-xs font-medium text-danger-ink">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Classes communes aux contrôles de saisie (champ texte, liste, zone de texte). */
export function controlClasses(hasError: boolean, extra?: string): string {
  return [
    "w-full rounded-md border bg-surface px-3.5 text-base text-ink shadow-xs sm:text-sm",
    "transition duration-200 ease-premium placeholder:text-subtle",
    "hover:border-line-strong focus:outline-none focus:ring-4",
    "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-subtle",
    hasError
      ? "border-danger focus:border-danger focus:ring-danger/15"
      : "border-line focus:border-brand focus:ring-brand/15",
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}
