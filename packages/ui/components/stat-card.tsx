import type { ReactNode } from "react";
import { cx } from "../utilities";
import { CARD_LIFT } from "./card";
import { Icon } from "./icons";

export interface StatTrend {
  direction: "up" | "down" | "flat";
  /** Texte de la variation, ex. « +12 % vs mois dernier ». */
  label: string;
  /** Une hausse n'est pas toujours positive (ex. coûts) : on précise le sens. */
  sentiment?: "positive" | "negative" | "neutral";
}

export type StatTone = "brand" | "accent" | "success" | "warning" | "danger" | "neutral";

/** Tuiles d'icônes pastel, esprit tableau de bord clair et aéré (référence « Over View »). */
const iconTones: Record<StatTone, string> = {
  brand: "bg-brand-soft text-brand-ink ring-brand/15",
  accent: "bg-accent-soft text-accent-ink ring-accent/20",
  success: "bg-success-soft text-success-ink ring-success/20",
  warning: "bg-warning-soft text-warning-ink ring-warning/20",
  danger: "bg-danger-soft text-danger-ink ring-danger/20",
  neutral: "bg-surface-muted text-muted ring-line",
};

/** Indicateur clé : tuile d'icône pastel, valeur affirmée, intitulé et variation compacte. */
export function StatCard({
  label,
  value,
  hint,
  trend,
  icon,
  tone = "brand",
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: string | undefined;
  trend?: StatTrend;
  icon?: ReactNode;
  tone?: StatTone;
  className?: string | undefined;
}) {
  const sentiment =
    trend?.sentiment ??
    (trend?.direction === "down" ? "negative" : trend?.direction === "up" ? "positive" : "neutral");
  const sentimentClass = {
    positive: "bg-success-soft text-success-ink",
    negative: "bg-danger-soft text-danger-ink",
    neutral: "bg-surface-muted text-muted",
  }[sentiment];

  return (
    <div
      className={cx(
        "group relative flex flex-col items-start gap-2.5 overflow-hidden rounded-2xl border border-line/60 bg-surface p-4 shadow-card sm:flex-row sm:items-center sm:gap-4 sm:p-5",
        CARD_LIFT,
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden
          className={cx(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset [&>svg]:h-5 [&>svg]:w-5 sm:h-12 sm:w-12 sm:rounded-2xl sm:[&>svg]:h-[22px] sm:[&>svg]:w-[22px]",
            iconTones[tone],
          )}
        >
          {icon}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="tabular text-[26px] leading-none font-bold tracking-tight text-ink sm:text-[28px]">
          {value}
        </p>
        <p className="text-[12px] leading-snug font-medium text-muted">{label}</p>
        {trend ? (
          <p className="mt-0.5">
            <span
              className={cx(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                sentimentClass,
              )}
            >
              <Icon
                name={
                  trend.direction === "up"
                    ? "arrow-up"
                    : trend.direction === "down"
                      ? "arrow-down"
                      : "minus"
                }
                className="h-3 w-3"
              />
              {trend.label}
            </span>
          </p>
        ) : null}
        {hint ? (
          <p className="mt-0.5 truncate text-[11px] leading-snug text-subtle">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}
