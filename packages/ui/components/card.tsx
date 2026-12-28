import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "../utilities";

/** Micro-animation commune des cartes cliquables : léger soulèvement et ombre plus large au survol. */
export const CARD_LIFT =
  "transition duration-200 ease-premium hover:-translate-y-0.5 hover:shadow-card-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0";

/**
 * Surface de contenu claire façon maquettes « Inventory » / « Personal Finance » :
 * fond blanc pur, angles de 20 px, aucune bordure visible, ombre très douce et diffuse.
 * `interactive` : la carte se soulève légèrement au survol.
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
        "flex flex-col rounded-[1.25rem] bg-surface shadow-card",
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
    <header className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 pb-2.5 sm:px-5 sm:pt-5 sm:pb-3">
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow ? <p className="text-[11px] font-medium text-subtle">{eyebrow}</p> : null}
        <h2 className="text-[15px] leading-snug font-bold tracking-[-0.01em] text-ink sm:text-[16px]">
          {title}
        </h2>
        {description ? <p className="text-xs leading-relaxed text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={cx("flex flex-col gap-3.5 px-4 py-4 sm:px-5", className)} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cx(
        "mt-auto flex flex-wrap items-center justify-end gap-2 px-4 pt-2 pb-4 sm:px-5",
        className,
      )}
    />
  );
}
