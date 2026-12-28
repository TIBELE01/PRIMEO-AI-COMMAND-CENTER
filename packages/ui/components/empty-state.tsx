import type { ReactNode } from "react";
import { cx } from "../utilities";
import { Icon, type IconName } from "./icons";

/** État vide, état d'erreur ou module à venir : icône, titre, explication et actions. */
export function EmptyState({
  icon = "inbox",
  tone = "neutral",
  title,
  description,
  actions,
  children,
  className,
  headingLevel = 2,
}: {
  icon?: IconName;
  tone?: "neutral" | "brand" | "danger";
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Niveau du titre : 1 quand l'état occupe toute la page (404, erreur), 2 dans une page. */
  headingLevel?: 1 | 2 | 3;
}) {
  const Heading = `h${headingLevel}` as const;
  const tones = {
    neutral: "bg-surface-muted text-muted ring-line",
    brand: "bg-brand-soft text-brand-ink ring-brand/15",
    danger: "bg-danger-soft text-danger-ink ring-danger/20",
  } as const;

  return (
    <div className={cx("flex flex-col items-center gap-3 px-5 py-10 text-center", className)}>
      <span
        aria-hidden
        className={cx(
          "flex h-16 w-16 items-center justify-center rounded-[1.4rem] ring-1 ring-inset",
          tones[tone],
        )}
      >
        <Icon name={icon} className="h-7 w-7" />
      </span>
      <div className="flex max-w-sm flex-col gap-1">
        <Heading className="text-base font-bold tracking-tight text-ink">{title}</Heading>
        {description ? (
          <p className="text-[13px] leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      {children}
      {actions ? (
        <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
