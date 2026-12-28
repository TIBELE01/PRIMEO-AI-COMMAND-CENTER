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

/**
 * Tuiles d'icônes pastel mesurées sur la maquette « Inventory Management » :
 * menthe (#DCEFE7 / #2F6B4F) pour les indicateurs nominaux, gris-bleu (#E9EFF4 / #1B3B4F)
 * pour les compteurs neutres, rose (#F8DDDD) pour les alertes.
 */
const iconTones: Record<StatTone, string> = {
  brand: "bg-success-soft text-success-ink",
  success: "bg-success-soft text-success-ink",
  accent: "bg-surface-muted text-ink",
  neutral: "bg-surface-muted text-ink",
  warning: "bg-warning-soft text-warning-ink",
  danger: "bg-danger-soft text-danger-ink",
};

/**
 * Indicateur clé « Over View » : tuile d'icône carrée arrondie à gauche, gros chiffre gras
 * et libellé dessous à droite. La 4e carte d'alerte peut prendre un fond rosé très léger
 * (#FDF6F6) comme « Out of Stock » sur la maquette.
 */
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
        "group relative flex min-w-0 flex-row items-center gap-3 overflow-hidden rounded-[1.25rem] p-4 shadow-card sm:gap-3.5 sm:p-4.5",
        tone === "danger" ? "bg-[#fdf6f6]" : "bg-surface",
        CARD_LIFT,
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden
          className={cx(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl sm:h-12 sm:w-12 [&>svg]:h-5 [&>svg]:w-5 sm:[&>svg]:h-6 sm:[&>svg]:w-6",
            iconTones[tone],
          )}
        >
          {icon}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="tabular text-[24px] leading-none font-bold tracking-[-0.03em] text-ink sm:text-[28px]">
          {value}
        </p>
        <p className="mt-1.5 text-xs leading-snug font-medium text-muted sm:text-[13px]">{label}</p>
        {trend ? (
          <p className="mt-1.5">
            <span
              className={cx(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] leading-tight font-semibold",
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
        {hint ? <p className="mt-1 truncate text-[11px] leading-snug text-subtle">{hint}</p> : null}
      </div>
    </div>
  );
}
