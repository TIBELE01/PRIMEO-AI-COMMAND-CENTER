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

const iconTones: Record<StatTone, string> = {
  brand: "bg-brand-soft text-brand-ink",
  accent: "bg-accent-soft text-accent-ink",
  success: "bg-success-soft text-success-ink",
  warning: "bg-warning-soft text-warning-ink",
  danger: "bg-danger-soft text-danger-ink",
  neutral: "bg-surface-muted text-muted",
};

/** Indicateur clé compact : valeur en grand, intitulé, variation éventuelle. */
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
  hint?: string;
  trend?: StatTrend;
  icon?: ReactNode;
  tone?: StatTone;
  className?: string;
}) {
  const sentiment =
    trend?.sentiment ??
    (trend?.direction === "down" ? "negative" : trend?.direction === "up" ? "positive" : "neutral");
  const sentimentClass = {
    positive: "text-success-ink",
    negative: "text-danger-ink",
    neutral: "text-muted",
  }[sentiment];

  return (
    <div
      className={cx(
        "flex flex-col gap-1.5 rounded-2xl border border-line/70 bg-surface p-4 shadow-card sm:p-5",
        CARD_LIFT,
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="pt-0.5 text-xs font-medium text-muted">{label}</p>
        {icon ? (
          <span
            aria-hidden
            className={cx(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl [&>svg]:h-4 [&>svg]:w-4",
              iconTones[tone],
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p className="tabular text-[26px] leading-none font-semibold tracking-tight text-ink sm:text-3xl">
        {value}
      </p>
      {trend ? (
        <p className={cx("flex items-center gap-1 text-xs font-medium", sentimentClass)}>
          <Icon
            name={
              trend.direction === "up"
                ? "arrow-up"
                : trend.direction === "down"
                  ? "arrow-down"
                  : "minus"
            }
            className="h-3.5 w-3.5"
          />
          {trend.label}
        </p>
      ) : null}
      {hint ? <p className="text-[11.5px] leading-snug text-subtle">{hint}</p> : null}
    </div>
  );
}
