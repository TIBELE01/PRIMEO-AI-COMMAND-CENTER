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

/** Halo très discret qui réchauffe la carte sans nuire à la lisibilité. */
const washes: Record<StatTone, string> = {
  brand: "bg-brand/15",
  accent: "bg-accent/15",
  success: "bg-success/15",
  warning: "bg-warning/15",
  danger: "bg-danger/15",
  neutral: "bg-subtle/10",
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
        "group relative flex min-w-0 flex-col items-start gap-3 overflow-hidden rounded-[1.65rem] border border-line/40 bg-surface p-4 shadow-card sm:flex-row sm:items-center sm:gap-4 sm:p-5",
        CARD_LIFT,
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute -top-10 -right-8 h-28 w-28 rounded-full opacity-60 blur-2xl transition duration-300 group-hover:opacity-100",
          washes[tone],
        )}
      />
      {icon ? (
        <span
          aria-hidden
          className={cx(
            "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ring-inset [&>svg]:h-5 [&>svg]:w-5 sm:h-13 sm:w-13 sm:[&>svg]:h-6 sm:[&>svg]:w-6",
            iconTones[tone],
          )}
        >
          {icon}
        </span>
      ) : null}
      <div className="relative flex min-w-0 flex-1 flex-col gap-1">
        <p className="tabular text-[28px] leading-none font-bold tracking-[-0.04em] text-ink sm:text-[30px]">
          {value}
        </p>
        <p className="text-[12.5px] leading-snug font-semibold text-muted">{label}</p>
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
        {hint ? <p className="truncate text-[11.5px] leading-snug text-subtle">{hint}</p> : null}
      </div>
    </div>
  );
}
