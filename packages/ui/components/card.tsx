import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../utilities";

/** Micro-animation commune des cartes cliquables : léger soulèvement et ombre plus large au survol. */
export const CARD_LIFT =
  "transition duration-200 ease-premium hover:-translate-y-0.5 hover:shadow-card-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0";

/**
 * Surface de contenu premium : blanc pur, angles très arrondis (24–28 px), ombre douce
 * teintée bleu nuit. `interactive` : la carte se soulève au survol.
 */
export function Card({
  className,
  interactive = false,
  ...props
}: HTMLAttributes<HTMLElement> & { interactive?: boolean }) {
  return (
    <section
      {...props}
      className={cx(
        "flex flex-col rounded-[1.75rem] border border-line/40 bg-surface shadow-card",
        interactive && CARD_LIFT,
        className,
      )}
    />
  );
}

export function CardHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line/40 px-5 py-4 sm:px-6 sm:py-5">
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow ? (
          <p className="inline-flex w-fit items-center gap-1.5 text-[10px] font-bold tracking-[0.17em] text-brand-ink uppercase">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />
            {eyebrow}
          </p>
        ) : null}
        <h2 className="text-[17px] leading-snug font-bold tracking-[-0.02em] text-ink">{title}</h2>
        {description ? (
          <p className="text-[13px] leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...props} className={cx("flex flex-col gap-4 px-5 py-5 sm:px-6 sm:py-6", className)} />
  );
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cx(
        "flex flex-wrap items-center justify-end gap-2 rounded-b-[1.75rem] border-t border-line/40 bg-surface-muted/60 px-5 py-3 sm:px-6",
        className,
      )}
    />
  );
}
