import { useId, type ReactNode } from "react";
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

export interface LineSeries {
  label: string;
  values: number[];
  color: string;
  /** Couleur de fond de l'étiquette de fin (contraste blanc ≥ 4,5). */
  badgeColor?: string;
}

/** Construit une courbe lissée (Catmull-Rom → Bézier) à partir de points écran. */
function smoothPath(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) return "";
  const [firstX, firstY] = points[0]!;
  let d = `M${firstX.toFixed(1)},${firstY.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** Rectangle aux seuls sommets supérieurs arrondis (barres « Inflow »). */
function topRoundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.max(0, Math.min(r, w / 2, h));
  if (h <= 0) return "";
  return [
    `M${x.toFixed(1)},${(y + h).toFixed(1)}`,
    `L${x.toFixed(1)},${(y + radius).toFixed(1)}`,
    `Q${x.toFixed(1)},${y.toFixed(1)} ${(x + radius).toFixed(1)},${y.toFixed(1)}`,
    `L${(x + w - radius).toFixed(1)},${y.toFixed(1)}`,
    `Q${(x + w).toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + radius).toFixed(1)}`,
    `L${(x + w).toFixed(1)},${(y + h).toFixed(1)}`,
    "Z",
  ].join(" ");
}

/** Échelle « ronde » pour les axes Y (graduations 10k, 20k… comme sur la maquette). */
function niceScale(minValue: number, maxValue: number, count = 4) {
  const roughSpan = maxValue - minValue || Math.abs(maxValue) || 1;
  const roughStep = roughSpan / count;
  const mag = 10 ** Math.floor(Math.log10(roughStep));
  const norm = roughStep / mag;
  const step = (norm > 5 ? 10 : norm > 2 ? 5 : norm > 1 ? 2 : 1) * mag;
  let niceMin = Math.floor(minValue / step) * step;
  if (minValue >= 0) niceMin = Math.max(0, niceMin);
  const niceMax = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let value = niceMin; value <= niceMax + step * 0.001; value += step) {
    ticks.push(Math.abs(value) < step * 1e-6 ? 0 : value);
  }
  return { min: niceMin, max: niceMax === niceMin ? niceMin + step : niceMax, ticks };
}

/** Formatage court des graduations (ex. 40000 → « 40k »). */
export function compactAxisValue(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  if (abs >= 1_000) return `${Number((value / 1_000).toFixed(1))}k`;
  return `${Number(value.toFixed(abs < 10 ? 1 : 0))}`;
}

function EmptyChart({
  label,
  height,
  onDark = false,
  className,
}: {
  label: string;
  height: number;
  onDark?: boolean;
  className?: string | undefined;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cx(
        "flex items-center justify-center rounded-2xl text-xs",
        onDark ? "text-[#8fb0c5]" : "text-subtle",
        className,
      )}
      style={{ height }}
    >
      Pas assez de mesures pour tracer la courbe
    </div>
  );
}

/**
 * Grande courbe d'aire lissée façon maquette fintech : ligne cyan sur fond bleu nuit ou
 * bleu pétrole sur fond clair, petits points ronds sur les relevés, grille pointillée et
 * ligne de cible en pointillés cyan.
 */
export function AreaChart({
  values,
  labels,
  target = null,
  height = 210,
  variant = "light",
  label,
  formatValue = (value: number) => compactAxisValue(value),
  className,
}: {
  values: number[];
  labels?: string[] | undefined;
  target?: number | null | undefined;
  height?: number;
  variant?: "light" | "onDark";
  label: string;
  formatValue?: (value: number) => string;
  className?: string | undefined;
}) {
  const rawId = `pm-area-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const dark = variant === "onDark";
  const width = 640;
  if (values.length < 2) {
    return <EmptyChart label={label} height={height} onDark={dark} className={className} />;
  }
  const all = target === null || target === undefined ? values : [...values, target];
  const minRaw = Math.min(...all);
  const maxRaw = Math.max(...all);
  const scale = niceScale(minRaw, maxRaw, 4);
  const span = scale.max - scale.min || 1;
  const padX = 12;
  const padTop = 16;
  const padBottom = labels && labels.length === values.length ? 26 : 12;
  const plotH = height - padTop - padBottom;
  const x = (index: number) => padX + (index / (values.length - 1)) * (width - padX * 2);
  const y = (value: number) => padTop + (1 - (value - scale.min) / span) * plotH;
  const pts = values.map((value, index) => [x(index), y(value)] as const);
  const line = smoothPath(pts);
  const last = pts[pts.length - 1]!;
  const first = pts[0]!;
  const baseline = height - padBottom;
  const area = `${line} L${last[0].toFixed(1)},${baseline.toFixed(1)} L${first[0].toFixed(1)},${baseline.toFixed(1)} Z`;
  const strokeMain = dark ? "#7fd8ec" : "#1b6f8a";
  const gridValues = scale.ticks.slice(1, -1);

  return (
    <svg
      role="img"
      aria-label={`${label} — minimum ${formatValue(minRaw)}, maximum ${formatValue(maxRaw)}, dernier ${formatValue(values[values.length - 1]!)}`}
      viewBox={`0 0 ${width} ${height}`}
      className={cx("block h-auto w-full", className)}
    >
      <defs>
        <linearGradient id={`${rawId}-fill`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop
            offset="0%"
            stopColor={dark ? "#2ad4e8" : "#26c6da"}
            stopOpacity={dark ? 0.32 : 0.22}
          />
          <stop offset="100%" stopColor={dark ? "#1597b8" : "#26c6da"} stopOpacity="0" />
        </linearGradient>
      </defs>

      {gridValues.map((tick) => (
        <line
          key={tick}
          x1={padX}
          x2={width - padX}
          y1={y(tick)}
          y2={y(tick)}
          stroke={dark ? "#16455e" : "#dce4ea"}
          strokeOpacity={dark ? 0.9 : 1}
          strokeWidth="1"
          strokeDasharray="3 5"
        />
      ))}

      {target === null || target === undefined ? null : (
        <line
          x1={padX}
          x2={width - padX}
          y1={y(target)}
          y2={y(target)}
          stroke={dark ? "#2ad4e8" : "#1597b8"}
          strokeOpacity="0.8"
          strokeWidth="1.4"
          strokeDasharray="6 5"
        />
      )}

      <path d={area} fill={`url(#${rawId}-fill)`} />
      <path
        d={line}
        fill="none"
        stroke={strokeMain}
        strokeWidth={dark ? 2.2 : 2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {pts.map(([px, py], index) => (
        <g key={index}>
          <circle
            cx={px}
            cy={py}
            r="3"
            fill={dark ? "#7fd8ec" : strokeMain}
            stroke={dark ? "#07273e" : "#ffffff"}
            strokeWidth="1.4"
          />
          <circle cx={px} cy={py} r="12" fill="transparent">
            <title>
              {labels?.[index] ? `${labels[index]} · ` : ""}
              {formatValue(values[index]!)}
            </title>
          </circle>
        </g>
      ))}

      {labels && labels.length === values.length
        ? [0, Math.floor((labels.length - 1) / 2), labels.length - 1]
            .filter((index, pos, self) => index >= 0 && self.indexOf(index) === pos)
            .map((index) => (
              <text
                key={index}
                x={x(index)}
                y={height - 6}
                textAnchor={index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle"}
                fontSize="11"
                fontWeight="500"
                fill={dark ? "#8fb0c5" : "var(--pm-subtle)"}
              >
                {labels[index]}
              </text>
            ))
        : null}
    </svg>
  );
}

/**
 * Deux courbes lissées superposées façon « Expense vs Profit » (maquette 1) et « Compare Costs »
 * (maquette 2) : lignes marine et saumon, grille horizontale pointillée, axes Y en « k », labels
 * en abscisses et pastilles d'étiquettes fixées aux derniers relevés.
 */
export function DualLineChart({
  series,
  labels,
  height = 230,
  label,
  formatValue = (value: number) => compactAxisValue(value),
  className,
}: {
  series: LineSeries[];
  labels: string[];
  height?: number;
  label: string;
  formatValue?: (value: number) => string;
  className?: string | undefined;
}) {
  const rawId = `pm-dual-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const usable = series.filter((item) => item.values.length >= 2);
  const count = labels.length;
  const width = 680;
  if (usable.length === 0 || count < 2) {
    return <EmptyChart label={label} height={height} className={className} />;
  }
  const aligned = usable.map((item) => ({
    ...item,
    values: item.values.slice(-count).length === count ? item.values.slice(-count) : item.values,
  }));
  const pointCount = Math.min(count, ...aligned.map((item) => item.values.length));
  const trimmedLabels = labels.slice(labels.length - pointCount);
  const allValues = aligned.flatMap((item) => item.values.slice(-pointCount));
  const scale = niceScale(Math.min(...allValues), Math.max(...allValues), 4);
  const span = scale.max - scale.min || 1;
  const padLeft = 46;
  const padRight = 22;
  const padTop = 26;
  const padBottom = 30;
  const plotH = height - padTop - padBottom;
  const plotW = width - padLeft - padRight;
  const x = (index: number) =>
    padLeft + (pointCount > 1 ? (index / (pointCount - 1)) * plotW : plotW / 2);
  const y = (value: number) => padTop + (1 - (value - scale.min) / span) * plotH;

  const geometries = aligned.map((item) => {
    const vals = item.values.slice(-pointCount);
    const pts = vals.map((value, index) => [x(index), y(value)] as const);
    return { ...item, values: vals, pts, line: smoothPath(pts), last: pts[pts.length - 1]! };
  });

  // Pastilles de fin : placées à droite du dernier point, séparées verticalement si besoin.
  const pillH = 22;
  const pills = geometries.map((geo) => {
    const text = `${geo.label.length > 14 ? `${geo.label.slice(0, 13)}…` : geo.label} ${formatValue(geo.values[geo.values.length - 1]!)}`;
    const w = Math.max(74, Math.min(156, text.length * 5.8 + 16));
    const desiredX = geo.last[0] + 10;
    const px = Math.min(desiredX, width - w - 4);
    return {
      geo,
      text,
      w,
      px,
      py: Math.min(Math.max(geo.last[1] - pillH / 2, 2), height - padBottom - pillH),
    };
  });
  for (let i = 1; i < pills.length; i += 1) {
    const prev = pills[i - 1]!;
    const curr = pills[i]!;
    if (Math.abs(curr.px - prev.px) < Math.max(curr.w, prev.w) && curr.py < prev.py + pillH + 6) {
      curr.py = Math.min(prev.py + pillH + 6, height - padBottom - pillH);
      if (curr.py < prev.py + pillH + 6) prev.py = Math.max(2, curr.py - pillH - 6);
    }
  }

  const labelIndexes =
    trimmedLabels.length <= 7
      ? trimmedLabels.map((_, index) => index)
      : [0, 1, 2, 3, 4, 5, 6].map((slot) => Math.round((slot / 6) * (trimmedLabels.length - 1)));
  const uniqueLabelIndexes = [...new Set(labelIndexes)];
  const highlightXIndex = uniqueLabelIndexes[uniqueLabelIndexes.length - 1] ?? 0;

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      className={cx("block h-auto w-full", className)}
    >
      <defs>
        {geometries.map((geo, index) => (
          <linearGradient
            key={geo.label}
            id={`${rawId}-area-${index}`}
            x1="0%"
            y1="0%"
            x2="0%"
            y2="100%"
          >
            <stop offset="0%" stopColor={geo.color} stopOpacity={index === 0 ? 0.12 : 0.04} />
            <stop offset="100%" stopColor={geo.color} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>

      {scale.ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={y(tick)}
            y2={y(tick)}
            stroke="var(--pm-line)"
            strokeWidth="1"
            strokeDasharray="3 5"
          />
          <text
            x={padLeft - 8}
            y={y(tick) + 3.5}
            textAnchor="end"
            fontSize="10.5"
            fontWeight="500"
            fill="var(--pm-subtle)"
          >
            {compactAxisValue(tick)}
          </text>
        </g>
      ))}

      {geometries.map((geo, index) => {
        const baseline = height - padBottom;
        const first = geo.pts[0]!;
        const last = geo.pts[geo.pts.length - 1]!;
        const area = `${geo.line} L${last[0].toFixed(1)},${baseline.toFixed(1)} L${first[0].toFixed(1)},${baseline.toFixed(1)} Z`;
        return (
          <g key={`${geo.label}-${index}`}>
            {index === 0 ? <path d={area} fill={`url(#${rawId}-area-${index})`} /> : null}
            <path
              d={geo.line}
              fill="none"
              stroke={geo.color}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {geo.pts.map(([px, py], pointIndex) => (
              <g key={pointIndex}>
                <circle
                  cx={px}
                  cy={py}
                  r="2.8"
                  fill={geo.color}
                  stroke="var(--pm-surface)"
                  strokeWidth="1.4"
                />
                <circle cx={px} cy={py} r="12" fill="transparent">
                  <title>
                    {`${trimmedLabels[pointIndex] ? `${trimmedLabels[pointIndex]} · ` : ""}${geo.label} : ${formatValue(geo.values[pointIndex]!)}`}
                  </title>
                </circle>
              </g>
            ))}
          </g>
        );
      })}

      {pills.map(({ geo, text, w, px, py }) => (
        <g key={`pill-${geo.label}`}>
          <line
            x1={geo.last[0]}
            y1={geo.last[1]}
            x2={px}
            y2={py + pillH / 2}
            stroke={geo.color}
            strokeWidth="1"
            strokeOpacity="0.7"
          />
          <rect x={px} y={py} width={w} height={pillH} rx="5" fill={geo.badgeColor ?? geo.color} />
          <text
            x={px + w / 2}
            y={py + 14.5}
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="#ffffff"
          >
            {text}
          </text>
        </g>
      ))}

      {uniqueLabelIndexes.map((index) => {
        const cxPos = x(index);
        const text = trimmedLabels[index] ?? "";
        const isHighlighted = index === highlightXIndex && trimmedLabels.length > 4;
        if (isHighlighted) {
          const pillW = Math.max(30, text.length * 7 + 12);
          return (
            <g key={index}>
              <rect
                x={cxPos - pillW / 2}
                y={height - 22}
                width={pillW}
                height={19}
                rx="9.5"
                fill="#26c6da"
              />
              <text
                x={cxPos}
                y={height - 8.5}
                textAnchor="middle"
                fontSize="10"
                fontWeight="700"
                fill="#142a3e"
              >
                {text}
              </text>
            </g>
          );
        }
        return (
          <text
            key={index}
            x={cxPos}
            y={height - 8}
            textAnchor="middle"
            fontSize="10.5"
            fontWeight="500"
            fill="var(--pm-subtle)"
          >
            {text}
          </text>
        );
      })}
    </svg>
  );
}

/**
 * Histogramme vertical façon « Inflow » (maquette 2) : barres bleu nuit à sommet arrondi,
 * les plus fortes valeurs surlignées en dégradé cyan (#2AD4E8 → #1597B8) avec leur valeur
 * au-dessus, graduations Y à gauche et fines lignes de grille en pointillés.
 */
export function ColumnChart({
  values,
  labels,
  height = 215,
  highlightCount = 3,
  label,
  formatValue = (value: number) => compactAxisValue(value),
  className,
}: {
  values: number[];
  labels?: string[] | undefined;
  height?: number;
  highlightCount?: number;
  label: string;
  formatValue?: (value: number) => string;
  className?: string | undefined;
}) {
  const rawId = `pm-col-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const width = 640;
  if (values.length === 0) {
    return <EmptyChart label={label} height={height} className={className} />;
  }
  const maxValue = Math.max(...values, 0);
  const minValue = Math.min(...values, 0);
  const scale = niceScale(minValue, maxValue, 4);
  const span = scale.max - scale.min || 1;
  const padLeft = 44;
  const padRight = 10;
  const padTop = 28;
  const padBottom = labels && labels.length === values.length ? 26 : 10;
  const plotH = height - padTop - padBottom;
  const plotW = width - padLeft - padRight;
  const y = (value: number) => padTop + (1 - (value - scale.min) / span) * plotH;
  const zeroY = y(Math.max(0, scale.min));
  const band = plotW / values.length;
  const barW = Math.min(26, band * 0.6);

  const highlighted = new Set(
    values
      .map((value, index) => ({ value, index }))
      .sort((a, b) => b.value - a.value || b.index - a.index)
      .slice(0, Math.max(0, highlightCount))
      .map((entry) => entry.index),
  );

  const labelStep = Math.max(1, Math.ceil(values.length / 8));

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      className={cx("block h-auto w-full", className)}
    >
      <defs>
        <linearGradient id={`${rawId}-cyan`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#2ad4e8" />
          <stop offset="100%" stopColor="#1597b8" />
        </linearGradient>
      </defs>

      {scale.ticks.map((tick) => (
        <g key={tick}>
          {tick !== scale.min ? (
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--pm-line)"
              strokeWidth="1"
              strokeDasharray="3 5"
            />
          ) : null}
          <text
            x={padLeft - 8}
            y={y(tick) + 3.5}
            textAnchor="end"
            fontSize="10.5"
            fontWeight="500"
            fill="var(--pm-subtle)"
          >
            {compactAxisValue(tick)}
          </text>
        </g>
      ))}

      {values.map((value, index) => {
        const bx = padLeft + band * index + (band - barW) / 2;
        const by = y(value);
        const h = value >= scale.min ? Math.max(2, zeroY - by) : 2;
        const isHi = highlighted.has(index);
        return (
          <g key={index}>
            <path
              d={topRoundedRect(bx, zeroY - h, barW, h, 5)}
              fill={isHi ? `url(#${rawId}-cyan)` : "var(--pm-ink)"}
            >
              <title>
                {`${labels?.[index] ? `${labels[index]} · ` : ""}${formatValue(value)}`}
              </title>
            </path>
            {isHi ? (
              <text
                x={bx + barW / 2}
                y={zeroY - h - 7}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="700"
                fill="#0e7490"
              >
                {formatValue(value)}
              </text>
            ) : null}
            {labels && labels.length === values.length && index % labelStep === 0 ? (
              <text
                x={bx + barW / 2}
                y={height - 7}
                textAnchor="middle"
                fontSize="10"
                fontWeight="500"
                fill="var(--pm-subtle)"
              >
                {labels[index]}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Diagramme en anneau (donut) : segments francs partant de 12 h (sans bordure arrondie ni
 * grande séparation, comme « Inventory Values » et « Costs »), valeur au centre.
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
              const circle = (
                <circle
                  key={segment.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={segment.color}
                  strokeWidth={stroke}
                  strokeDasharray={`${dash} ${circumference - dash}`}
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
          <span
            className="tabular leading-none font-bold tracking-[-0.03em] text-ink"
            style={{ fontSize: Math.max(18, Math.round(size * 0.21)) }}
          >
            {center}
          </span>
        ) : null}
        {centerLabel ? (
          <span className="mt-1 text-[10px] leading-tight font-medium text-subtle">
            {centerLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Légende associée à un graphique : pastille carrée (maquette « Inventory »), libellé et valeur. */
export function ChartLegend({
  items,
  shape = "square",
  className,
}: {
  items: ChartLegendItem[];
  shape?: "square" | "dot";
  className?: string;
}) {
  return (
    <ul className={cx("flex flex-col gap-2.5", className)}>
      {items.map((item) => (
        <li key={item.label} className="flex items-center justify-between gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className={cx(
                "h-2.5 w-2.5 shrink-0",
                shape === "square" ? "rounded-[3px]" : "rounded-full",
              )}
              style={{ backgroundColor: item.color }}
            />
            <span className="truncate font-medium text-muted">{item.label}</span>
          </span>
          {item.value !== undefined ? (
            <span className="tabular shrink-0 text-[13px] font-bold text-ink">{item.value}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Jauge linéaire pilule unie (barres « Top 10 » et mini-barres « Goals » des maquettes). */
export function BarMeter({
  value,
  max = 100,
  color = "#2e4e62",
  label,
  size = "md",
  trackClassName,
  className,
}: {
  value: number;
  max?: number;
  color?: string;
  label: string;
  /** xs = 6 px (mini-barres Goals), sm = 8 px (classements), md = 10 px. */
  size?: "xs" | "sm" | "md";
  trackClassName?: string | undefined;
  className?: string;
}) {
  const percent =
    max > 0 ? Math.min(100, Math.max(value > 0 ? 4 : 0, Math.round((value / max) * 100))) : 0;
  const heightClass = size === "xs" ? "h-1.5" : size === "sm" ? "h-2" : "h-2.5";
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(max, Math.max(0, Math.round(value)))}
      className={cx(
        "w-full overflow-hidden rounded-full bg-surface-muted",
        heightClass,
        trackClassName,
        className,
      )}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${percent}%`, backgroundColor: color }}
      />
    </div>
  );
}
