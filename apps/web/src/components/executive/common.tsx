import type { AlertSeverity, KpiStatus } from "@primeo/shared";
import { cx, type Tone } from "@primeo/ui";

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

/**
 * Courbe d'évolution lissée (SVG) avec aire dégradée, point final et ligne de cible optionnelle.
 * Décorative : la valeur et le statut restent toujours affichés à côté.
 */
export function Sparkline({
  values,
  target,
  width = 160,
  height = 40,
  label,
  className,
}: {
  values: number[];
  target?: number | null | undefined;
  width?: number;
  height?: number;
  label: string;
  className?: string;
}) {
  if (values.length < 2) {
    return <span className="text-xs text-subtle">Pas assez de mesures</span>;
  }
  const all = target === null || target === undefined ? values : [...values, target];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const padX = 3;
  const padY = 5;
  const x = (index: number) => (index / (values.length - 1)) * (width - padX * 2) + padX;
  const y = (value: number) => height - padY - ((value - min) / span) * (height - padY * 2);
  const points = values.map((value, index) => [x(index), y(value)] as const);
  let line = `M${points[0]![0].toFixed(1)},${points[0]![1].toFixed(1)}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[index - 1] ?? points[index]!;
    const p1 = points[index]!;
    const p2 = points[index + 1]!;
    const p3 = points[index + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    line += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  const area = `${line} L${last[0].toFixed(1)},${height} L${points[0]![0].toFixed(1)},${height} Z`;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={cx("max-w-full overflow-visible", className ?? "text-brand")}
    >
      {target === null || target === undefined ? null : (
        <line
          x1="0"
          x2={width}
          y1={y(target)}
          y2={y(target)}
          stroke="currentColor"
          strokeOpacity="0.3"
          strokeWidth="1.2"
          strokeDasharray="3 4"
        />
      )}
      <path d={area} fill="currentColor" fillOpacity="0.12" stroke="none" />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last[0]} cy={last[1]} r="2.8" fill="currentColor" />
      <circle cx={last[0]} cy={last[1]} r="5.5" fill="currentColor" fillOpacity="0.18" />
    </svg>
  );
}
