import type { SelectHTMLAttributes } from "react";
import { controlClasses, Field } from "./field";
import { Icon } from "./icons";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

/** Liste déroulante native (accessible et adaptée au tactile), habillée aux couleurs Primeo. */
export function Select({
  label,
  error,
  hint,
  id,
  className,
  required,
  children,
  ...props
}: SelectProps) {
  return (
    <Field label={label} error={error} hint={hint} id={id} required={required}>
      {(control) => (
        <div className="relative">
          <select
            {...props}
            {...control}
            required={required}
            className={controlClasses(!!error, `h-11 appearance-none pr-10 ${className ?? ""}`)}
          >
            {children}
          </select>
          <Icon
            name="chevron-down"
            className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-subtle"
          />
        </div>
      )}
    </Field>
  );
}
