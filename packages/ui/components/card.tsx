import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../utilities";

/** Micro-animation commune des cartes cliquables : léger soulèvement et ombre plus large au survol. */
export const CARD_LIFT =
  "transition duration-200 ease-premium hover:-translate-y-0.5 hover:shadow-card-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0";

/**
 * Surface de contenu : fond blanc, angles généreux, ombre très discrète.
 * `interactive` : la carte se soulève de 2 px au survol (cartes d'agents, de missions, de rapports, d'indicateurs).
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
        "flex flex-col rounded-2xl border border-line/70 bg-surface shadow-card",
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
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 px-5 py-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        {eyebrow ? (
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-brand-ink">
            {eyebrow}
          </p>
        ) : null}
        <h2 className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
        {description ? (
          <p className="text-[13px] leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cx("flex flex-col gap-4 px-5 py-5", className)} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cx(
        "flex flex-wrap items-center justify-end gap-2 rounded-b-2xl border-t border-line/60 bg-surface-muted px-5 py-3",
        className,
      )}
    />
  );
}
