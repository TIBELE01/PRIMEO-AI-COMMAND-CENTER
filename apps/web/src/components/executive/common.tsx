import type { AlertSeverity, KpiStatus } from "@primeo/shared";
import type { Tone } from "@primeo/ui";

export const dateTime = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "—";
export const dateOnly = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString("fr-FR", { dateStyle: "medium" }) : "—";

export const severityTone = (severity: AlertSeverity): Tone =>
  severity === "critical" ? "danger" : severity === "warning" ? "warning" : "brand";
export const kpiTone = (status: KpiStatus): Tone =>
  status === "on_track"
    ? "success"
    : status === "at_risk"
      ? "warning"
      : status === "off_track"
        ? "danger"
        : "neutral";

export const number = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("fr-FR", { maximumFractionDigits: digits }).format(value);

/** Courbe d'évolution (SVG) avec ligne de cible optionnelle ; décorative, le chiffre reste affiché. */
export function Sparkline({
  values,
  target,
  width = 160,
  height = 40,
  label,
}: {
  values: number[];
  target?: number | null | undefined;
  width?: number;
  height?: number;
  label: string;
}) {
  if (values.length < 2) {
    return <span className="text-xs text-subtle">Pas assez de mesures</span>;
  }
  const all = target === null || target === undefined ? values : [...values, target];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const x = (index: number) => (index / (values.length - 1)) * (width - 4) + 2;
  const y = (value: number) => height - 3 - ((value - min) / span) * (height - 6);
  const path = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="max-w-full text-brand"
    >
      {target === null || target === undefined ? null : (
        <line
          x1="0"
          x2={width}
          y1={y(target)}
          y2={y(target)}
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeDasharray="3 3"
        />
      )}
      <path d={path.join(" ")} fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}
