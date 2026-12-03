import type { TextareaHTMLAttributes } from "react";
import { controlClasses, Field } from "./field";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

/** Zone de texte multiligne (consignes de mission, instructions d'agent…). */
export function Textarea({
  label,
  error,
  hint,
  id,
  className,
  required,
  rows = 4,
  ...props
}: TextareaProps) {
  return (
    <Field label={label} error={error} hint={hint} id={id} required={required}>
      {(control) => (
        <textarea
          {...props}
          {...control}
          rows={rows}
          required={required}
          className={controlClasses(
            !!error,
            `min-h-24 resize-y py-2.5 leading-relaxed ${className ?? ""}`,
          )}
        />
      )}
    </Field>
  );
}
