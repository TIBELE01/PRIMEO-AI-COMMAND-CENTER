import type { ReactNode } from "react";
import { cx } from "../utilities";

const toneColors = {
  brand: "#0055ff",
  accent: "#ff6600",
  success: "#00a352",
  warning: "#e07f1a",
  danger: "#d41313",
  violet: "#7c3aed",
} as const;

/**
 * Anneau de progression (jauges circulaires des tableaux de bord premium).
 * Le pourcentage est annoncé via `role="progressbar"` ; le contenu central est décoratif.
 */
export function ProgressRing({
  value,
  label,
  size = 76,
  stroke = 8,
  tone = "brand",
  children,
  className,
}: {
  /** Pourcentage de 0 à 100. */
  value: number;
  label: string;
  size?: number;
  stroke?: number;
  tone?: keyof typeof toneColors;
  /** Contenu affiché au centre (par défaut « 40 % »). */
  children?: ReactNode;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dash = (clamped / 100) * circumference;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped}
      className={cx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg aria-hidden viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--pm-line)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={toneColors[tone]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
        />
      </svg>
      <span className="tabular absolute inset-0 flex items-center justify-center text-[13px] font-bold text-ink">
        {children ?? `${clamped} %`}
      </span>
    </div>
  );
}
