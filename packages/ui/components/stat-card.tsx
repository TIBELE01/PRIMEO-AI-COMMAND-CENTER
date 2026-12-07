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

/** Indicateur clé : valeur en grand, intitulé, variation. */
export function StatCard({
  label,
  value,
  hint,
  trend,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  trend?: StatTrend;
  icon?: ReactNode;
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
        "flex flex-col gap-3 rounded-xl border border-line/80 bg-surface p-6 shadow-card",
        CARD_LIFT,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-muted">{label}</p>
        {icon ? <span className="text-subtle">{icon}</span> : null}
      </div>
      <p className="tabular text-3xl font-semibold tracking-tight text-ink">{value}</p>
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
      {hint ? <p className="text-xs text-subtle">{hint}</p> : null}
    </div>
  );
}
