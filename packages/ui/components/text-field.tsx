import type { InputHTMLAttributes } from "react";
import { controlClasses, Field } from "./field";

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

/** Champ de saisie : libellé, aide et message d'erreur reliés au champ. */
export function TextField({
  label,
  error,
  hint,
  id,
  className,
  required,
  ...props
}: TextFieldProps) {
  return (
    <Field label={label} error={error} hint={hint} id={id} required={required}>
      {(control) => (
        <input
          {...props}
          {...control}
          required={required}
          className={controlClasses(!!error, `h-11 ${className ?? ""}`)}
        />
      )}
    </Field>
  );
}
