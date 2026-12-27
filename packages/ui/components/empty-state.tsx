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
    neutral:
      "bg-gradient-to-br from-[#64748b] to-[#a3b1c6] text-white shadow-[0_12px_24px_-12px_rgb(100_116_139/0.55)]",
    brand:
      "bg-gradient-to-br from-[#0055ff] to-[#4f8cff] text-white shadow-[0_12px_24px_-12px_rgb(0_85_255/0.7)]",
    danger:
      "bg-gradient-to-br from-[#d41313] to-[#fb7185] text-white shadow-[0_12px_24px_-12px_rgb(212_19_19/0.6)]",
  } as const;

  return (
    <div className={cx("flex flex-col items-center gap-3 px-5 py-9 text-center", className)}>
      <span
        aria-hidden
        className={cx("flex h-14 w-14 items-center justify-center rounded-2xl", tones[tone])}
      >
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <div className="flex max-w-sm flex-col gap-1">
        <Heading className="text-[15px] font-semibold tracking-tight text-ink">{title}</Heading>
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
