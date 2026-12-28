import { useId, type ReactNode } from "react";
import { cx } from "../utilities";

const toneColors = {
  brand: "#0055ff",
  cyan: "#22d3ee",
  accent: "#ff6600",
  success: "#00a352",
  warning: "#e07f1a",
  danger: "#d41313",
  neutral: "#94a3b8",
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
  variant = "light",
  children,
  className,
}: {
  /** Pourcentage de 0 à 100. */
  value: number;
  label: string;
  size?: number;
  stroke?: number;
  tone?: keyof typeof toneColors;
  /** `onDark` : piste claire translucide et texte blanc pour les cartes bleu nuit. */
  variant?: "light" | "onDark";
  /** Contenu affiché au centre (par défaut « 40 % »). */
  children?: ReactNode;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dash = (clamped / 100) * circumference;
  const gradientId = `pm-ring-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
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
        {variant === "onDark" ? (
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={tone === "danger" ? "#fb7185" : "#67e8f9"} />
              <stop offset="100%" stopColor={tone === "danger" ? "#e11d48" : "#3b82f6"} />
            </linearGradient>
          </defs>
        ) : null}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={variant === "onDark" ? "rgb(255 255 255 / 0.14)" : "var(--pm-surface-muted)"}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={variant === "onDark" ? `url(#${gradientId})` : toneColors[tone]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
        />
      </svg>
      <span
        className={cx(
          "tabular absolute inset-0 flex items-center justify-center font-bold",
          variant === "onDark" ? "text-white" : "text-ink",
        )}
        style={{ fontSize: Math.max(11, Math.round(size * 0.2)) }}
      >
        {children ?? `${clamped} %`}
      </span>
    </div>
  );
}
