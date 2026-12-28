import type { ButtonHTMLAttributes } from "react";
import { cx } from "../utilities";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-gradient-to-r from-[#0055ff] to-[#2f7bff] text-white shadow-brand hover:shadow-card-hover hover:brightness-110",
  secondary:
    "border border-line/50 bg-surface text-ink shadow-card hover:border-brand/25 hover:bg-brand-soft/50",
  ghost: "text-muted hover:bg-brand-soft/70 hover:text-brand-ink",
  // Rouge constant (#D41313) : contraste suffisant avec le texte blanc, en clair comme en sombre.
  danger: "bg-gradient-to-r from-[#e11d48] to-[#d41313] text-white hover:brightness-110",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-11 px-4 text-[13px] sm:h-10",
  md: "h-11 px-5 text-sm",
  lg: "h-12 px-6 text-base",
};

/** Classes d'un bouton, réutilisables sur un lien (`<Link className={buttonClasses()}>`). */
export function buttonClasses(
  options: { variant?: ButtonVariant; size?: ButtonSize; className?: string | undefined } = {},
) {
  return cx(
    "inline-flex items-center justify-center gap-2 rounded-xl font-semibold whitespace-nowrap",
    "transition duration-200 ease-premium active:translate-y-px",
    "disabled:pointer-events-none disabled:opacity-55",
    variants[options.variant ?? "primary"],
    sizes[options.size ?? "md"],
    options.className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, className })}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

/** Indicateur de chargement. */
export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cx(
        "h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent",
        className,
      )}
    />
  );
}
