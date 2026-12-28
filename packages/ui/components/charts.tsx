import type { ReactNode } from "react";
import { cx } from "../utilities";

export interface ChartSegment {
  label: string;
  value: number;
  color: string;
}

export interface ChartLegendItem {
  label: string;
  value?: ReactNode;
  color: string;
}

/**
 * Diagramme en anneau (donut) : segments colorés sur une piste discrète, valeur au centre.
 * Le détail textuel reste lisible à côté via `ChartLegend` (accessibilité et lecture mobile).
 */
export function DonutChart({
  segments,
  size = 132,
  stroke = 16,
  ariaLabel,
  center,
  centerLabel,
  className,
}: {
  segments: ChartSegment[];
  size?: number;
  stroke?: number;
  ariaLabel: string;
  center?: ReactNode;
  centerLabel?: string;
  className?: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const visible = segments.filter((segment) => segment.value > 0);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  let offset = 0;
  return (
    <div
      role="img"
      aria-label={ariaLabel}
      className={cx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg aria-hidden viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--pm-surface-muted)"
          strokeWidth={stroke}
        />
        {total > 0
          ? visible.map((segment) => {
              const dash = (segment.value / total) * circumference;
              const gap = visible.length > 1 ? Math.min(8, dash / 3) : 0;
              const length = Math.max(0.01, dash - gap);
              const circle = (
                <circle
                  key={segment.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={segment.color}
                  strokeWidth={stroke}
                  strokeLinecap="round"
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += dash;
              return circle;
            })
          : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
        {center !== undefined ? (
          <span className="tabular text-[22px] leading-none font-bold tracking-tight text-ink">
            {center}
          </span>
        ) : null}
        {centerLabel ? (
          <span className="mt-1 text-[9.5px] leading-tight font-bold tracking-[0.1em] text-subtle uppercase">
            {centerLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Légende associée à un graphique : pastille de couleur, libellé et valeur alignée. */
export function ChartLegend({
  items,
  className,
}: {
  items: ChartLegendItem[];
  className?: string;
}) {
  return (
    <ul className={cx("flex flex-col gap-1.5", className)}>
      {items.map((item) => (
        <li key={item.label} className="flex items-center justify-between gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
              style={{ backgroundColor: item.color }}
            />
            <span className="truncate text-muted">{item.label}</span>
          </span>
          {item.value !== undefined ? (
            <span className="tabular shrink-0 font-bold text-ink">{item.value}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Jauge linéaire arrondie, colorée en dégradé (barres de classement, avancement). */
export function BarMeter({
  value,
  max = 100,
  color = "#0055ff",
  label,
  className,
}: {
  value: number;
  max?: number;
  color?: string;
  label: string;
  className?: string;
}) {
  const percent =
    max > 0 ? Math.min(100, Math.max(value > 0 ? 4 : 0, Math.round((value / max) * 100))) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className={cx("h-2 w-full overflow-hidden rounded-full bg-line/60", className)}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{
          width: `${percent}%`,
          background: `linear-gradient(90deg, ${color}, ${color}b3)`,
        }}
      />
    </div>
  );
}
