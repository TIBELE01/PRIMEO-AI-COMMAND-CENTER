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

/** Tuiles d'icônes en dégradé, façon tableau de bord fintech premium. */
const iconTones: Record<StatTone, string> = {
  brand: "bg-gradient-to-br from-[#0055ff] to-[#4f8cff] text-white shadow-brand",
  accent:
    "bg-gradient-to-br from-[#ff6600] to-[#ff9a4d] text-white shadow-[0_10px_22px_-10px_rgb(255_102_0/0.65)]",
  success:
    "bg-gradient-to-br from-[#00a352] to-[#34d399] text-white shadow-[0_10px_22px_-10px_rgb(0_163_82/0.6)]",
  warning:
    "bg-gradient-to-br from-[#e07f1a] to-[#fbbf24] text-white shadow-[0_10px_22px_-10px_rgb(224_127_26/0.6)]",
  danger:
    "bg-gradient-to-br from-[#d41313] to-[#fb7185] text-white shadow-[0_10px_22px_-10px_rgb(212_19_19/0.6)]",
  neutral:
    "bg-gradient-to-br from-[#475569] to-[#94a3b8] text-white shadow-[0_10px_22px_-10px_rgb(71_85_105/0.5)]",
};

const glowTones: Record<StatTone, string> = {
  brand: "bg-brand/10",
  accent: "bg-accent/10",
  success: "bg-success/10",
  warning: "bg-warning/10",
  danger: "bg-danger/10",
  neutral: "bg-subtle/10",
};

/** Indicateur clé premium : tuile d'icône colorée, valeur en grand, variation en pastille. */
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
        "group relative flex flex-col gap-2 overflow-hidden rounded-3xl border border-line/60 bg-surface p-4 shadow-card sm:p-5",
        CARD_LIFT,
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute -top-12 -right-10 h-32 w-32 rounded-full blur-2xl",
          glowTones[tone],
        )}
      />
      <div className="relative flex items-start justify-between gap-3">
        <p className="pt-1 text-[11px] leading-tight font-semibold tracking-[0.12em] text-subtle uppercase">
          {label}
        </p>
        {icon ? (
          <span
            aria-hidden
            className={cx(
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl [&>svg]:h-5 [&>svg]:w-5",
              iconTones[tone],
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p className="tabular relative text-[30px] leading-none font-bold tracking-tight text-ink sm:text-[34px]">
        {value}
      </p>
      {trend ? (
        <p className="relative">
          <span
            className={cx(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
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
      {hint ? <p className="relative text-[11.5px] leading-snug text-subtle">{hint}</p> : null}
    </div>
  );
}
