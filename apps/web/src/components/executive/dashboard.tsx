"use client";

import {
  ALERT_SEVERITY_LABELS,
  DASHBOARD_WIDGET_LABELS,
  DASHBOARD_WIDGETS,
  KPI_STATUS_LABELS,
  MEETING_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  missionStatusMeta,
  type DashboardLayout,
  type DashboardWidgetId,
  type ExecutiveOverview,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  BarMeter,
  Button,
  Card,
  cx,
  DonutChart,
  Icon,
  ProgressRing,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useId, useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime, kpiTone, number, severityTone } from "./common";

export interface DashboardActions {
  refresh: () => Promise<ActionResult<ExecutiveOverview>>;
  saveLayout: (layout: DashboardLayout) => Promise<ActionResult<{ ok: true }>>;
  resetLayout: () => Promise<ActionResult<{ ok: true }>>;
}

type Entry = DashboardLayout["widgets"][number];

/** Ordre par défaut : budget et KPIs en tête, puis missions, directions et alertes. */
const DEFAULT_ORDER: DashboardWidgetId[] = [
  "budget",
  "kpis",
  "missions",
  "directions",
  "alerts",
  "approvals",
  "meetings",
  "reports",
  "safeguards",
];
const FULL_BY_DEFAULT = new Set<DashboardWidgetId>([]);

/** Répartition 12 colonnes sur grand écran (système de tailles half/full conservé). */
function widgetSpanClass(id: DashboardWidgetId, size: Entry["size"]): string {
  if (size === "full") return "lg:col-span-12";
  switch (id) {
    case "budget":
    case "missions":
      return "md:col-span-2 lg:col-span-8";
    case "kpis":
    case "directions":
    case "alerts":
    case "approvals":
    case "meetings":
      return "lg:col-span-4";
    case "reports":
    case "safeguards":
      return "lg:col-span-6";
  }
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const heroDate = (iso: string) =>
  capitalize(
    new Date(iso).toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
    }),
  );
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });

/** Fusionne la mise en page enregistrée avec le catalogue : un widget ajouté plus tard apparaît, un widget inconnu disparaît. */
export function resolveLayout(saved: DashboardLayout | null): Entry[] {
  const known = new Set<DashboardWidgetId>(DASHBOARD_WIDGETS);
  const entries: Entry[] = [];
  for (const entry of saved?.widgets ?? []) {
    if (known.has(entry.id) && !entries.some((e) => e.id === entry.id)) entries.push(entry);
  }
  for (const id of DEFAULT_ORDER) {
    if (!entries.some((e) => e.id === id)) {
      entries.push({ id, visible: true, size: FULL_BY_DEFAULT.has(id) ? "full" : "half" });
    }
  }
  return entries;
}

/* --- Palette Primeo : bleu #0055FF, orange #FF6600, bleu nuit #0B1B3A -------- */
const BRAND = "#0055ff";
const ACCENT = "#ff6600";
const NIGHT = "#0b1b3a";
const SUCCESS = "#00a352";
const WARNING = "#e07f1a";
const DANGER = "#d41313";
const NEUTRAL = "#94a3b8";
const SLATE = "#cbd5e1";

const MISSION_STATUS_COLORS: Record<string, string> = {
  draft: NEUTRAL,
  pending: ACCENT,
  in_progress: BRAND,
  awaiting_approval: WARNING,
  validated: SUCCESS,
  blocked: DANGER,
  completed: NIGHT,
  failed: "#b11010",
  cancelled: SLATE,
};

type TileTone = "brand" | "accent" | "success" | "danger" | "neutral";

const TILE_ICONS: Record<TileTone, { chip: string; bar: string }> = {
  brand: { chip: "bg-brand-soft text-brand-ink", bar: "bg-brand" },
  accent: { chip: "bg-accent-soft text-accent-ink", bar: "bg-accent" },
  success: { chip: "bg-success-soft text-success-ink", bar: "bg-success" },
  danger: { chip: "bg-danger-soft text-danger-ink", bar: "bg-danger" },
  neutral: { chip: "bg-surface-muted text-ink", bar: "bg-night-900" },
};

/** Tuile KPI minimaliste : chiffre dominant, icône colorée, barre d'accent. */
function KpiTile({
  label,
  value,
  icon,
  tone,
}: {
  label: string;
  value: string | number;
  icon: "missions" | "approvals" | "performance" | "settings" | "alert";
  tone: TileTone;
}) {
  const palette = TILE_ICONS[tone];
  return (
    <div className="group relative flex min-w-0 items-center gap-3.5 overflow-hidden rounded-[1.25rem] bg-surface p-4 shadow-card transition duration-200 ease-premium hover:-translate-y-0.5 hover:shadow-card-hover motion-reduce:transition-none">
      <span
        aria-hidden
        className={cx(
          "h-1.5 w-1.5 shrink-0 self-start rounded-full",
          tone === "success" ? "bg-success" : tone === "danger" ? "bg-danger" : "bg-accent",
        )}
      />
      <span
        aria-hidden
        className={cx(
          "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl [&>svg]:h-6 [&>svg]:w-6",
          palette.chip,
        )}
      >
        <Icon name={icon} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="tabular text-[28px] leading-none font-bold tracking-[-0.03em] text-ink">
          {value}
        </p>
        <p className="mt-1.5 truncate text-xs font-medium text-muted">{label}</p>
      </div>
      <span aria-hidden className={cx("absolute inset-x-0 bottom-0 h-1", palette.bar)} />
    </div>
  );
}

export function ExecutiveDashboard({
  initial,
  layout: savedLayout,
  actions,
  firstName,
}: {
  initial: ExecutiveOverview;
  layout: DashboardLayout | null;
  actions: DashboardActions;
  /** Prénom de la personne connectée, utilisé pour le libellé accessible du tableau de bord. */
  firstName?: string | undefined;
}) {
  const { toast } = useToast();
  const [overview, setOverview] = useState(initial);
  const [saved, setSaved] = useState<Entry[]>(() => resolveLayout(savedLayout));
  const [draft, setDraft] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const editing = draft !== null;
  const entries = draft ?? saved;
  // Un widget n'est proposé que si l'API a renvoyé sa section (droit de lecture correspondant).
  const available = (id: DashboardWidgetId) => overview[id] !== undefined;

  const move = (index: number, delta: number) => {
    if (!draft) return;
    const next = [...draft];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    if (item) next.splice(target, 0, item);
    setDraft(next);
  };
  const patch = (id: DashboardWidgetId, change: Partial<Entry>) =>
    setDraft((draft ?? []).map((e) => (e.id === id ? { ...e, ...change } : e)));

  const refresh = () =>
    startTransition(async () => {
      const result = await actions.refresh();
      if (result.ok) {
        setOverview(result.data);
        setError(null);
      } else setError(result.message);
    });
  const save = () =>
    startTransition(async () => {
      if (!draft) return;
      const result = await actions.saveLayout({ widgets: draft });
      if (result.ok) {
        setSaved(draft);
        setDraft(null);
        toast({ title: "Mise en page enregistrée", tone: "success" });
      } else setError(result.message);
    });
  const reset = () =>
    startTransition(async () => {
      const result = await actions.resetLayout();
      if (result.ok) {
        setSaved(resolveLayout(null));
        setDraft(null);
        toast({ title: "Mise en page par défaut rétablie", tone: "success" });
      } else setError(result.message);
    });

  const shown = entries.filter((e) => (editing ? available(e.id) : e.visible && available(e.id)));

  const summaryTiles: Array<{
    key: string;
    label: string;
    value: string | number;
    icon: "missions" | "approvals" | "performance" | "settings" | "alert";
    tone: TileTone;
  }> = [];
  if (overview.missions) {
    summaryTiles.push({
      key: "missions",
      label: "Missions en cours",
      value: overview.missions.inProgress.length,
      icon: "missions",
      tone: "brand",
    });
  }
  if (overview.approvals) {
    summaryTiles.push({
      key: "approvals",
      label: "À valider",
      value: overview.approvals.pending,
      icon: "approvals",
      tone: "accent",
    });
  }
  if (overview.kpis) {
    const { onTrack, atRisk, offTrack, noData } = overview.kpis.counts;
    summaryTiles.push({
      key: "kpis",
      label: "KPI dans la cible",
      value: `${onTrack}/${onTrack + atRisk + offTrack + noData}`,
      icon: "performance",
      tone: "success",
    });
  }
  if (overview.budget) {
    summaryTiles.push({
      key: "budget",
      label: "Budget IA consommé",
      value: overview.budget.percent !== null ? `${Math.round(overview.budget.percent)} %` : "—",
      icon: "performance",
      tone: overview.budget.exceeded ? "danger" : overview.budget.warning ? "accent" : "neutral",
    });
  }
  if (overview.directions) {
    summaryTiles.push({
      key: "directions",
      label: "Directions actives",
      value: overview.directions.filter((d) => d.activeAgents > 0).length,
      icon: "settings",
      tone: "brand",
    });
  }
  const heroTiles = summaryTiles.slice(0, overview.alerts ? 3 : 4);
  if (overview.alerts) {
    heroTiles.push({
      key: "alerts",
      label: "Alertes actives",
      value: overview.alerts.active,
      icon: "alert",
      tone: "danger",
    });
  }

  const halted = overview.safeguards?.systemHalted === true;
  const statusLabel = overview.safeguards
    ? halted
      ? "Arrêt d'urgence actif"
      : "Système opérationnel"
    : null;

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="h-7 w-1.5 rounded-full bg-gradient-to-b from-brand to-accent"
            />
            <h1 className="text-[19px] leading-tight font-bold tracking-[-0.015em] text-ink sm:text-[21px]">
              Over View
            </h1>
          </div>
          <span className="sr-only">
            {firstName ? ` — Tableau de bord de ${firstName}` : " — Tableau de bord"}
          </span>
          <span className="text-xs font-medium text-muted">{heroDate(overview.generatedAt)}</span>
          {statusLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted shadow-xs">
              <span
                aria-hidden
                className={cx("h-1.5 w-1.5 rounded-full", halted ? "bg-danger" : "bg-success")}
              />
              {statusLabel}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <Button size="sm" disabled={pending} onClick={save}>
                Enregistrer
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() => setDraft(null)}
              >
                Annuler
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={reset}>
                Rétablir par défaut
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" disabled={pending} onClick={refresh}>
                <Icon name="activity" className="h-4 w-4" />
                Actualiser
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setDraft(saved)}>
                Personnaliser
              </Button>
            </>
          )}
        </div>
      </div>

      {heroTiles.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4 lg:gap-4">
          {heroTiles.map((tile) => (
            <KpiTile
              key={tile.key}
              label={tile.label}
              value={tile.value}
              icon={tile.icon}
              tone={tile.tone}
            />
          ))}
        </div>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}
      {overview.safeguards?.systemHalted ? (
        <Alert tone="danger" title="Tout le système est à l'arrêt">
          Un arrêt d&apos;urgence global est actif.{" "}
          <Link className="underline" href="/safeguards">
            Voir les garde-fous
          </Link>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 lg:grid-cols-12 lg:grid-flow-dense lg:gap-5">
        {shown.map((entry) => {
          const index = entries.findIndex((e) => e.id === entry.id);
          return (
            <section
              key={entry.id}
              aria-label={DASHBOARD_WIDGET_LABELS[entry.id]}
              className={cx("min-w-0", widgetSpanClass(entry.id, entry.size))}
            >
              {editing ? (
                <div className="mb-2 flex flex-wrap items-center gap-2 rounded-2xl bg-surface p-2.5 text-sm shadow-card">
                  <span className="font-semibold text-ink">
                    {DASHBOARD_WIDGET_LABELS[entry.id]}
                  </span>
                  <span className="ml-auto flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Monter ${DASHBOARD_WIDGET_LABELS[entry.id]}`}
                      onClick={() => move(index, -1)}
                    >
                      ↑
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Descendre ${DASHBOARD_WIDGET_LABELS[entry.id]}`}
                      onClick={() => move(index, 1)}
                    >
                      ↓
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        patch(entry.id, { size: entry.size === "full" ? "half" : "full" })
                      }
                    >
                      {entry.size === "full" ? "Réduire" : "Élargir"}
                    </Button>
                    <Button
                      size="sm"
                      variant={entry.visible ? "secondary" : "primary"}
                      onClick={() => patch(entry.id, { visible: !entry.visible })}
                    >
                      {entry.visible ? "Masquer" : "Afficher"}
                    </Button>
                  </span>
                </div>
              ) : null}
              <div className={cx("h-full", editing && !entry.visible && "opacity-40")}>
                <Widget id={entry.id} overview={overview} expanded={entry.size === "full"} />
              </div>
            </section>
          );
        })}
      </div>
      {shown.length === 0 ? (
        <Card>
          <p className="px-6 py-8 text-sm text-muted">
            Aucun bloc à afficher. Utilisez « Personnaliser » pour en réactiver, ou vérifiez les
            droits de votre rôle.
          </p>
        </Card>
      ) : null}
    </div>
  );
}

/** Carte Primeo : bandeau bleu, titre court et lien de détail. */
function Panel({
  title,
  href,
  linkLabel = "Voir tout",
  accent = false,
  children,
}: {
  title: string;
  href?: string;
  linkLabel?: string;
  accent?: boolean;
  children: ReactNode;
}) {
  return (
    <Card className="h-full overflow-hidden ring-1 ring-line/40">
      <div className="flex h-full flex-col p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-line/60 pb-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className={cx("h-5 w-1 shrink-0 rounded-full", accent ? "bg-accent" : "bg-brand")}
            />
            <h2 className="truncate text-[15px] font-bold tracking-[-0.01em] text-ink sm:text-base">
              {title}
            </h2>
          </div>
          {href ? (
            <Link
              href={href}
              className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full px-2.5 text-xs font-semibold text-brand-ink transition hover:bg-brand-soft"
            >
              {linkLabel}
              <Icon name="chevron-right" className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </Card>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="py-3 text-sm text-muted">{children}</p>
);

const MiniPill = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span
    className={cx(
      "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold",
      className,
    )}
  >
    {children}
  </span>
);

/** Accordéon pour le détail secondaire : l'information reste présente et accessible. */
function MoreDetails({
  count,
  label,
  children,
}: {
  count: number;
  label: string;
  children: ReactNode;
}) {
  if (count <= 0) return null;
  return (
    <details className="group mt-2 rounded-2xl bg-surface-muted/70">
      <summary className="no-marker flex min-h-10 cursor-pointer items-center justify-between gap-2 px-3.5 text-xs font-semibold text-brand-ink">
        <span>
          {label} ({count})
        </span>
        <Icon
          name="chevron-down"
          className="h-4 w-4 shrink-0 transition group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="border-t border-line/60 px-3.5 py-2">{children}</div>
    </details>
  );
}

/** Histogramme compact aux couleurs Primeo, avec valeur du dernier point et barre surlignée. */
function SparkBars({
  values,
  labels,
  label,
  formatValue = (value: number) => `${number(value, 0)}`,
  height = 150,
}: {
  values: number[];
  labels?: string[] | undefined;
  label: string;
  formatValue?: (value: number) => string;
  height?: number;
}) {
  if (values.length === 0) return <EmptyChart label={label} height={height} />;
  const max = Math.max(...values, 1);
  const highest = values.indexOf(Math.max(...values));
  return (
    <div className="flex flex-col gap-1.5" role="img" aria-label={label}>
      <div className="flex items-end gap-1.5" style={{ height }}>
        {values.map((value, index) => (
          <div
            key={index}
            title={`${labels?.[index] ? `${labels[index]} · ` : ""}${formatValue(value)}`}
            className={cx(
              "min-w-0 flex-1 rounded-t-lg transition-[height] duration-500",
              index === highest ? "bg-gradient-to-t from-accent/80 to-accent" : "bg-brand/85",
            )}
            style={{ height: `${Math.max(4, (value / max) * 100)}%` }}
          />
        ))}
      </div>
      {labels && labels.length === values.length ? (
        <div className="flex gap-1.5 text-[10px] font-medium text-subtle">
          {labels.map((text, index) => (
            <span
              key={index}
              className={cx(
                "min-w-0 flex-1 truncate",
                index === 0
                  ? "text-left"
                  : index === labels.length - 1
                    ? "text-right"
                    : "text-center",
                index > 0 && index < labels.length - 1 && "hidden sm:block",
              )}
            >
              {text}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const EmptyChart = ({ label, height }: { label: string; height: number }) => (
  <div
    role="img"
    aria-label={label}
    className="flex items-center justify-center rounded-2xl text-xs text-subtle"
    style={{ height }}
  >
    Pas assez de mesures pour tracer la courbe
  </div>
);

/** Courbe d'aire Primeo (bleu / orange), lisible en clair comme en sombre. */
function SparkLine({
  values,
  labels,
  label,
  color = BRAND,
  height = 110,
  formatValue = (value: number) => number(value),
}: {
  values: number[];
  labels?: string[] | undefined;
  label: string;
  color?: string;
  height?: number;
  formatValue?: (value: number) => string;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (values.length < 2) return <EmptyChart label={label} height={height} />;
  const width = 480;
  const pad = 10;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (index: number) => pad + (index / (values.length - 1)) * (width - pad * 2);
  const y = (value: number) => pad + (1 - (value - min) / span) * (height - pad * 2);
  const points = values.map((value, index) => [x(index), y(value)] as const);
  const line = points
    .map(([px, py], index) => `${index === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${points[points.length - 1]![0].toFixed(1)},${height - pad} L${pad},${height - pad} Z`;
  const last = points[points.length - 1]!;
  return (
    <svg
      role="img"
      aria-label={`${label} — minimum ${formatValue(min)}, maximum ${formatValue(max)}, dernier ${formatValue(values[values.length - 1]!)}`}
      viewBox={`0 0 ${width} ${height}`}
      className="block h-auto w-full"
    >
      <defs>
        <linearGradient id={`pm-spark-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#pm-spark-${id})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {points.map(([px, py], index) => (
        <g key={index}>
          <circle cx={px} cy={py} r={index === points.length - 1 ? 4 : 2.5} fill={color} />
          <circle cx={px} cy={py} r="10" fill="transparent">
            <title>
              {labels?.[index] ? `${labels[index]} · ` : ""}
              {formatValue(values[index]!)}
            </title>
          </circle>
        </g>
      ))}
      <circle cx={last[0]} cy={last[1]} r="6" fill={color} fillOpacity="0.2" />
    </svg>
  );
}

/** Anneau de progression sur fond bleu nuit, aux couleurs Primeo. */
function NightRing({ value, label, size = 56 }: { value: number; label: string; size?: number }) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const stroke = 7;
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
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg aria-hidden viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgb(255 255 255 / 0.16)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#ff8533"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
        />
      </svg>
      <span className="tabular absolute inset-0 flex items-center justify-center text-sm font-bold text-white">
        {clamped} %
      </span>
    </div>
  );
}

/** Deux séries superposées (bleu Primeo / orange Primeo) + légende chiffrée. */
function MiniComparison({
  series,
  labels,
  label,
}: {
  series: Array<{ label: string; values: number[]; color: string }>;
  labels: string[];
  label: string;
}) {
  const usable = series.filter((item) => item.values.length >= 2);
  if (usable.length === 0) return <EmptyChart label={label} height={120} />;
  const all = usable.flatMap((item) => item.values);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const width = 480;
  const height = 120;
  const pad = 10;
  const x = (index: number, count: number) => pad + (index / (count - 1)) * (width - pad * 2);
  const y = (value: number) => pad + (1 - (value - min) / span) * (height - pad * 2);
  return (
    <div className="flex flex-col gap-2">
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full"
      >
        {usable.map((item) => {
          const pts = item.values.map(
            (value, index) => [x(index, item.values.length), y(value)] as const,
          );
          const path = pts
            .map(([px, py], index) => `${index === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`)
            .join(" ");
          return (
            <g key={item.label}>
              <path
                d={path}
                fill="none"
                stroke={item.color}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {pts.map(([px, py], index) => (
                <circle key={index} cx={px} cy={py} r="2.8" fill={item.color}>
                  <title>{`${labels[index] ? `${labels[index]} · ` : ""}${item.label} : ${number(item.values[index]!)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {usable.map((item) => (
          <li
            key={item.label}
            className="flex items-center gap-1.5 text-[11px] font-semibold text-muted"
          >
            <span
              aria-hidden
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: item.color }}
            />
            <span className="truncate">{item.label}</span>
            <span className="tabular text-ink">{number(item.values[item.values.length - 1]!)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BudgetInflow({ overview }: { overview: ExecutiveOverview }) {
  const b = overview.budget;
  const chartable = (overview.kpis?.items ?? [])
    .filter((item) => item.series.length >= 2)
    .slice(0, 3);
  const [selected, setSelected] = useState<string>("budget");
  const activeKpi =
    selected === "budget" ? undefined : chartable.find((item) => item.id === selected);

  if (!b) return null;

  const remaining = Math.max(0, b.budgetUsd - b.spentUsd);
  const alertThreshold = (b.budgetUsd * b.alertPercent) / 100;
  const budgetBars = [
    { label: "Consommé", value: Number(b.spentUsd.toFixed(2)) },
    { label: "Reste", value: Number(remaining.toFixed(2)) },
    { label: "Seuil", value: Number(alertThreshold.toFixed(2)) },
    { label: "Budget", value: Number(b.budgetUsd.toFixed(2)) },
  ];
  const percentClamped = Math.min(100, Math.max(0, b.percent ?? 0));

  return (
    <Panel title="Budget d'IA" href="/operations" linkLabel="Détail">
      <div className="flex h-full flex-col gap-4">
        <div className="no-scrollbar -mx-0.5 overflow-x-auto px-0.5 pb-0.5">
          <div
            role="group"
            aria-label="Série affichée dans le graphique du budget"
            className="flex w-max min-w-full items-center gap-1 rounded-full bg-surface-muted p-1"
          >
            {[
              { id: "budget", name: "Budget" },
              ...chartable.map((k) => ({ id: k.id, name: k.name })),
            ].map((tab) => {
              const active = tab.id === "budget" ? !activeKpi : activeKpi?.id === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  title={tab.name}
                  onClick={() => setSelected(tab.id)}
                  className={cx(
                    "min-h-11 shrink-0 rounded-full px-4 text-xs font-semibold whitespace-nowrap transition sm:min-h-9",
                    active
                      ? "bg-brand font-bold text-white shadow-brand"
                      : "text-muted hover:bg-surface hover:text-ink",
                  )}
                >
                  {tab.id === "budget" ? "Budget mensuel" : tab.name}
                </button>
              );
            })}
          </div>
        </div>

        {activeKpi ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted">{activeKpi.name}</p>
                <p className="tabular text-[28px] leading-tight font-bold tracking-[-0.03em] text-ink">
                  {activeKpi.latest ? number(activeKpi.latest.value) : "—"}{" "}
                  <span className="text-sm font-medium text-muted">{activeKpi.unit}</span>
                </p>
              </div>
              <Badge tone={kpiTone(activeKpi.state.status)}>
                {KPI_STATUS_LABELS[activeKpi.state.status]}
              </Badge>
            </div>
            <SparkBars
              values={activeKpi.series.map((point) => point.value)}
              labels={activeKpi.series.map((point) => shortDate(point.at))}
              label={`Histogramme de ${activeKpi.name}`}
              formatValue={(value) => `${number(value)}`}
              height={190}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-surface-muted/70 p-4">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-xs font-medium text-muted">Dépensé ce mois-ci</span>
                <p className="tabular text-[32px] leading-none font-bold tracking-[-0.03em] text-ink">
                  {number(b.spentUsd, 2)} $
                </p>
                <p className="text-xs text-muted">
                  sur {number(b.budgetUsd, 0)} $ · reste {number(remaining, 0)} $
                </p>
              </div>
              <ProgressRing
                value={b.percent ?? 0}
                label="Budget d'IA consommé"
                tone={b.exceeded ? "danger" : b.warning ? "accent" : "brand"}
                size={76}
                stroke={9}
              />
            </div>

            <SparkBars
              values={budgetBars.map((item) => item.value)}
              labels={budgetBars.map((item) => item.label)}
              label="Consommation et enveloppe du budget mensuel d'IA en dollars"
              formatValue={(value) => `${number(value, 0)} $`}
              height={165}
            />

            <div className="flex flex-col gap-2">
              <div
                role="progressbar"
                aria-label="Part du budget mensuel d'IA consommée"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(percentClamped)}
                className="h-2.5 w-full overflow-hidden rounded-full bg-surface-muted"
              >
                <div
                  className={cx(
                    "h-full rounded-full transition-[width] duration-500",
                    b.exceeded ? "bg-danger" : b.warning ? "bg-accent" : "bg-brand",
                  )}
                  style={{ width: `${percentClamped}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-medium text-muted">
                <span>Seuil d&apos;alerte {b.alertPercent} %</span>
                <span>
                  {b.percent !== null
                    ? `${Math.round(b.percent)} % consommés`
                    : "Budget non mesuré"}
                </span>
              </div>
            </div>
          </div>
        )}

        {b.exceeded ? (
          <p className="rounded-2xl bg-danger-soft px-3.5 py-2.5 text-xs font-semibold text-danger-ink">
            Budget dépassé{b.hardStop ? " : les appels sont bloqués." : "."}
          </p>
        ) : b.warning ? (
          <p className="rounded-2xl bg-warning-soft px-3.5 py-2.5 text-xs font-semibold text-warning-ink">
            Seuil d&apos;alerte ({b.alertPercent} %) atteint.
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

/** KPI : tuile bleu nuit avec anneau et courbe + répartition et barres d'objectif. */
function KpisGoals({ overview, expanded }: { overview: ExecutiveOverview; expanded: boolean }) {
  const k = overview.kpis;
  if (!k) return null;
  const { onTrack, atRisk, offTrack, noData } = k.counts;
  const total = onTrack + atRisk + offTrack + noData;
  const withSeries = k.items.filter((item) => item.series.length >= 2);
  const pair = withSeries.slice(0, 2);
  const segments = [
    { label: KPI_STATUS_LABELS.on_track, value: onTrack, color: BRAND },
    { label: KPI_STATUS_LABELS.at_risk, value: atRisk, color: ACCENT },
    { label: KPI_STATUS_LABELS.off_track, value: offTrack, color: DANGER },
    { label: KPI_STATUS_LABELS.no_data, value: noData, color: SLATE },
  ];
  const barColor = (status: string) =>
    status === "on_track"
      ? BRAND
      : status === "at_risk"
        ? ACCENT
        : status === "off_track"
          ? DANGER
          : NEUTRAL;
  const headline = withSeries[0];
  const visible = expanded ? k.items : k.items.slice(0, 4);
  const rest = expanded ? [] : k.items.slice(4);

  return (
    <Panel title="Indicateurs clés" href="/performance">
      <div className="flex flex-col gap-4">
        {headline ? (
          <div className="overflow-hidden rounded-2xl bg-night-900 p-4 text-white shadow-md ring-1 ring-white/10">
            <div className="mb-2 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-[#cbd5e1]">{headline.name}</p>
                <p className="tabular mt-1 text-[28px] leading-none font-bold tracking-[-0.03em] text-white">
                  {headline.latest ? number(headline.latest.value) : "—"}{" "}
                  <span className="text-sm font-medium text-[#cbd5e1]">{headline.unit}</span>
                </p>
              </div>
              {headline.state.progress !== null ? (
                <NightRing
                  value={headline.state.progress}
                  label={`Progression de ${headline.name}`}
                  size={56}
                />
              ) : null}
            </div>
            <SparkLine
              values={headline.series.map((point) => point.value)}
              labels={headline.series.map((point) => shortDate(point.at))}
              label={`Tendance de ${headline.name}`}
              color="#91b6fb"
              height={96}
            />
          </div>
        ) : (
          <div className="flex items-center gap-4 rounded-2xl bg-surface-muted/70 p-3.5">
            <DonutChart
              segments={segments}
              size={96}
              stroke={12}
              ariaLabel={`Indicateurs : ${onTrack} dans la cible, ${atRisk} à risque, ${offTrack} hors cible, ${noData} sans mesure`}
              center={total > 0 ? `${Math.round((onTrack / total) * 100)} %` : "—"}
              centerLabel="en cible"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                {segments.map((segment) => (
                  <div key={segment.label} className="flex items-center gap-1.5 text-[11px]">
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: segment.color }}
                    />
                    <span className="truncate font-medium text-muted">{segment.label}</span>
                    <span className="tabular ml-auto font-bold text-ink">{segment.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {pair.length === 2 ? (
          <div className="rounded-2xl bg-surface-muted/50 p-3">
            <p className="mb-1 truncate text-[11px] font-semibold text-muted">
              {pair[0]!.name} vs {pair[1]!.name}
            </p>
            <MiniComparison
              series={[
                {
                  label: pair[0]!.name,
                  values: pair[0]!.series.map((point) => point.value),
                  color: BRAND,
                },
                {
                  label: pair[1]!.name,
                  values: pair[1]!.series.map((point) => point.value),
                  color: ACCENT,
                },
              ]}
              labels={pair[0]!.series.map((point) => shortDate(point.at))}
              label={`Comparaison de ${pair[0]!.name} et ${pair[1]!.name}`}
            />
          </div>
        ) : null}

        {k.items.length === 0 ? (
          <Empty>Aucun indicateur à signaler.</Empty>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {visible.map((kpi) => {
                const progress = kpi.state.progress;
                return (
                  <li key={kpi.id} className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
                    >
                      <Icon name="performance" className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-[12.5px] font-semibold text-ink">{kpi.name}</p>
                        <span className="tabular shrink-0 text-xs font-bold text-ink">
                          {kpi.latest ? number(kpi.latest.value) : "—"} {kpi.unit}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <BarMeter
                          value={progress ?? 0}
                          color={barColor(kpi.state.status)}
                          size="xs"
                          label={`Objectif de ${kpi.name}`}
                        />
                        <span className="tabular w-9 shrink-0 text-right text-[11px] font-semibold text-muted">
                          {progress !== null ? `${Math.round(progress)}%` : "—"}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <MoreDetails count={rest.length} label="Autres indicateurs">
              <ul className="flex flex-col gap-3 py-1">
                {rest.map((kpi) => (
                  <li key={kpi.id} className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate font-medium text-ink">{kpi.name}</span>
                    <span className="tabular shrink-0 font-bold text-ink">
                      {kpi.latest ? number(kpi.latest.value) : "—"} {kpi.unit}
                    </span>
                    <span className="w-9 shrink-0 text-right text-[11px] text-muted">
                      {kpi.state.progress !== null ? `${Math.round(kpi.state.progress)}%` : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            </MoreDetails>
          </>
        )}
      </div>
    </Panel>
  );
}

function Widget({
  id,
  overview,
  expanded,
}: {
  id: DashboardWidgetId;
  overview: ExecutiveOverview;
  expanded: boolean;
}) {
  switch (id) {
    case "directions": {
      const items = overview.directions ?? [];
      const maxMissions = Math.max(1, ...items.map((item) => item.activeMissions));
      const shownItems = expanded ? items : items.slice(0, 6);
      const rest = expanded ? [] : items.slice(6);
      return (
        <Panel title="Activité des directions" href="/directors">
          {items.length === 0 ? (
            <Empty>Aucune direction.</Empty>
          ) : (
            <>
              <ul className="flex flex-col gap-3">
                {shownItems.map((d) => (
                  <li key={d.id} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="truncate font-semibold text-ink">{d.name}</span>
                      <span className="tabular shrink-0 text-sm font-bold text-brand-ink">
                        {d.activeMissions}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <BarMeter
                          value={d.activeMissions}
                          max={maxMissions}
                          color={BRAND}
                          size="sm"
                          label={`Missions en cours — ${d.name}`}
                        />
                      </div>
                      <span className="w-24 shrink-0 text-right text-[10.5px] font-medium text-subtle">
                        {d.activeAgents}/{d.agents} actifs
                      </span>
                    </div>
                    {d.blockedMissions > 0 ||
                    (d.openAlerts ?? 0) > 0 ||
                    (d.kpisOffTrack ?? 0) > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pl-0.5">
                        {d.blockedMissions > 0 ? (
                          <MiniPill className="bg-danger-soft text-danger-ink">
                            {d.blockedMissions} bloquée(s)
                          </MiniPill>
                        ) : null}
                        {d.openAlerts ? (
                          <MiniPill className="bg-warning-soft text-warning-ink">
                            {d.openAlerts} alerte(s)
                          </MiniPill>
                        ) : null}
                        {d.kpisOffTrack ? (
                          <MiniPill className="bg-danger-soft text-danger-ink">
                            {d.kpisOffTrack} KPI hors cible
                          </MiniPill>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              <MoreDetails count={rest.length} label="Autres directions">
                <ul className="flex flex-col gap-2 py-1">
                  {rest.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-3 text-xs">
                      <span className="truncate font-medium text-ink">{d.name}</span>
                      <span className="tabular shrink-0 font-bold text-brand-ink">
                        {d.activeMissions}
                      </span>
                      <span className="w-24 shrink-0 text-right text-[10.5px] text-subtle">
                        {d.activeAgents}/{d.agents} actifs
                      </span>
                    </li>
                  ))}
                </ul>
              </MoreDetails>
            </>
          )}
        </Panel>
      );
    }
    case "missions": {
      const m = overview.missions;
      if (!m) return null;
      const segments = Object.entries(m.counts)
        .filter(([, count]) => count > 0)
        .map(([status, count]) => ({
          label: missionStatusMeta(status).label,
          value: count,
          color: MISSION_STATUS_COLORS[status] ?? NEUTRAL,
        }));
      const total = Object.values(m.counts).reduce((sum, count) => sum + count, 0);
      const donutSegments =
        segments.length >= 2
          ? segments
          : [
              { label: "En cours", value: m.inProgress.length, color: BRAND },
              { label: "Terminées (7 j)", value: m.completed7d, color: NIGHT },
            ];
      const visible = expanded ? m.inProgress : m.inProgress.slice(0, 3);
      const rest = expanded ? [] : m.inProgress.slice(3);
      return (
        <Panel title="Missions" href="/missions">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3.5 rounded-2xl bg-surface-muted/70 p-3.5">
                <span
                  aria-hidden
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
                >
                  <Icon name="missions" className="h-6 w-6" />
                </span>
                <div>
                  <p className="tabular text-[26px] leading-none font-bold text-ink">{total}</p>
                  <p className="mt-1 text-xs font-medium text-muted">missions suivies</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line/60 p-3.5">
                <DonutChart
                  segments={donutSegments}
                  size={122}
                  stroke={18}
                  ariaLabel={`Répartition des missions : ${
                    donutSegments
                      .map((segment) => `${segment.label} ${segment.value}`)
                      .join(", ") || "aucune"
                  }`}
                  center={total}
                  centerLabel="missions"
                />
                {donutSegments.length > 0 ? (
                  <div className="min-w-32 flex-1 space-y-2">
                    {donutSegments.map((segment) => (
                      <div key={segment.label} className="flex items-center gap-2 text-xs">
                        <span
                          aria-hidden
                          className="h-2.5 w-2.5 shrink-0 rounded-sm"
                          style={{ backgroundColor: segment.color }}
                        />
                        <span className="truncate font-medium text-muted">{segment.label}</span>
                        <span className="tabular ml-auto font-bold text-ink">{segment.value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-subtle">Aucune mission enregistrée.</p>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {m.overdue > 0 ? <Badge tone="danger">{m.overdue} en retard</Badge> : null}
                <Badge tone="success">{m.completed7d} terminées sur 7 j</Badge>
              </div>
            </div>

            <div className="flex min-w-0 flex-col">
              {m.inProgress.length === 0 ? (
                <Empty>Aucune mission en cours.</Empty>
              ) : (
                <>
                  <ul className="flex flex-col divide-y divide-line/60">
                    {visible.map((mission) => (
                      <li key={mission.id} className="py-3 first:pt-0 last:pb-0">
                        <Link
                          href={`/missions/${mission.reference}`}
                          className="group flex flex-col gap-2"
                        >
                          <span className="flex items-start justify-between gap-2">
                            <span className="min-w-0 text-[13px] leading-snug font-semibold text-ink group-hover:text-brand-ink">
                              <span className="mr-1.5 text-xs font-bold text-brand-ink">
                                {mission.reference}
                              </span>
                              {mission.title}
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {mission.overdue ? <Badge tone="danger">En retard</Badge> : null}
                              <MiniPill className="bg-surface-muted text-muted">
                                {missionStatusMeta(mission.status).label}
                              </MiniPill>
                            </span>
                          </span>
                          <span className="flex items-center justify-between gap-2 text-[11px] text-subtle">
                            <span className="truncate">
                              {mission.lead ?? "Sans responsable"} · échéance{" "}
                              {dateTime(mission.dueAt)}
                            </span>
                            <span className="tabular shrink-0 font-semibold text-ink">
                              {Math.round(mission.progress)} %
                            </span>
                          </span>
                          <BarMeter
                            value={mission.progress}
                            color={mission.overdue ? DANGER : BRAND}
                            size="sm"
                            label={`Avancement de ${mission.reference}`}
                          />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <MoreDetails count={rest.length} label="Autres missions en cours">
                    <ul className="flex flex-col divide-y divide-line/60">
                      {rest.map((mission) => (
                        <li key={mission.id} className="py-2 first:pt-0 last:pb-0">
                          <Link
                            href={`/missions/${mission.reference}`}
                            className="flex items-center justify-between gap-3 text-xs hover:text-brand-ink"
                          >
                            <span className="min-w-0 truncate font-semibold text-ink">
                              <span className="mr-1.5 font-bold text-brand-ink">
                                {mission.reference}
                              </span>
                              {mission.title}
                            </span>
                            <span className="tabular shrink-0 font-bold text-ink">
                              {Math.round(mission.progress)} %
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </MoreDetails>
                </>
              )}
            </div>
          </div>
        </Panel>
      );
    }
    case "approvals": {
      const a = overview.approvals;
      if (!a) return null;
      const visible = expanded ? a.items : a.items.slice(0, 3);
      const rest = expanded ? [] : a.items.slice(3);
      return (
        <Panel title="Demandes de validation" href="/approvals" accent>
          <div className="mb-3 flex items-center gap-4 rounded-2xl bg-accent-soft/70 p-3.5">
            <span
              aria-hidden
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-surface text-accent-ink shadow-xs"
            >
              <Icon name="approvals" className="h-6 w-6" />
            </span>
            <div>
              <p className="tabular text-[26px] leading-none font-bold text-ink">{a.pending}</p>
              <p className="mt-1 text-xs font-medium text-accent-ink">en attente</p>
            </div>
            <div className="ml-auto border-l border-accent/25 pl-4 text-right">
              <p className="tabular text-xl leading-none font-bold text-accent-ink">{a.urgent}</p>
              <p className="mt-1 text-[11px] font-medium text-muted">urgente(s)</p>
            </div>
          </div>
          {a.items.length === 0 ? (
            <Empty>Rien à valider.</Empty>
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-line/60">
                {visible.map((item) => (
                  <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                    <Link
                      href="/approvals"
                      className="group flex items-center justify-between gap-3"
                    >
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[13px] font-semibold text-ink group-hover:text-brand-ink">
                          {item.title}
                        </span>
                        <span className="truncate text-[11px] text-subtle">
                          {item.reference} · {item.agent ?? "Système"} · {dateTime(item.createdAt)}
                          {item.urgency ? ` · ${item.urgency}` : ""}
                        </span>
                      </span>
                      <Icon
                        name="chevron-right"
                        className="h-4 w-4 shrink-0 text-subtle group-hover:text-brand-ink"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
              <MoreDetails count={rest.length} label="Autres demandes">
                <ul className="flex flex-col divide-y divide-line/60">
                  {rest.map((item) => (
                    <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                      <Link
                        href="/approvals"
                        className="block truncate text-xs font-medium text-ink hover:text-brand-ink"
                      >
                        {item.title} · {item.reference}
                      </Link>
                    </li>
                  ))}
                </ul>
              </MoreDetails>
            </>
          )}
        </Panel>
      );
    }
    case "alerts": {
      const a = overview.alerts;
      if (!a) return null;
      const others = Math.max(0, a.active - a.critical - a.warning);
      const segments = [
        { label: "Critiques", value: a.critical, color: DANGER },
        { label: "Avertissements", value: a.warning, color: ACCENT },
        { label: "Autres actives", value: others, color: BRAND },
      ];
      const visible = expanded ? a.items : a.items.slice(0, 3);
      const rest = expanded ? [] : a.items.slice(3);
      return (
        <Panel title="Alertes" href="/alerts" accent>
          <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-surface-muted/70 p-3.5">
            <DonutChart
              segments={segments}
              size={102}
              stroke={14}
              ariaLabel={`Alertes actives : ${a.active} dont ${a.critical} critiques et ${a.warning} avertissements`}
              center={a.active}
              centerLabel="actives"
            />
            <div className="flex min-w-36 flex-1 flex-col gap-2.5">
              <div className="flex flex-col gap-1.5">
                {segments.map((segment) => (
                  <div key={segment.label} className="flex items-center gap-2 text-xs">
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-sm"
                      style={{ backgroundColor: segment.color }}
                    />
                    <span className="truncate font-medium text-muted">{segment.label}</span>
                    <span className="tabular ml-auto font-bold text-ink">{segment.value}</span>
                  </div>
                ))}
              </div>
              {a.unqualified > 0 || a.escalated > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {a.unqualified > 0 ? (
                    <Badge tone="brand">{a.unqualified} à qualifier</Badge>
                  ) : null}
                  {a.escalated > 0 ? (
                    <Badge tone="warning">{a.escalated} escaladée(s)</Badge>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          {a.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucune alerte active.</Empty>
            </div>
          ) : (
            <>
              <ul className="mt-2 flex flex-col divide-y divide-line/60">
                {visible.map((item) => (
                  <li key={item.id} className="py-2.5 first:pt-2 last:pb-0">
                    <Link href="/alerts" className="group flex items-center justify-between gap-3">
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="truncate text-[13px] font-semibold text-ink group-hover:text-brand-ink">
                          {item.title}
                        </span>
                        <span className="truncate text-[11px] text-subtle">
                          {item.agentName ?? "Système"} · {dateTime(item.lastSeenAt)}
                        </span>
                      </span>
                      <Badge tone={severityTone(item.severity)} dot>
                        {ALERT_SEVERITY_LABELS[item.severity]}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
              <MoreDetails count={rest.length} label="Autres alertes">
                <ul className="flex flex-col divide-y divide-line/60">
                  {rest.map((item) => (
                    <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                      <Link
                        href="/alerts"
                        className="flex items-center justify-between gap-3 text-xs"
                      >
                        <span className="truncate font-medium text-ink">{item.title}</span>
                        <Badge tone={severityTone(item.severity)} dot>
                          {ALERT_SEVERITY_LABELS[item.severity]}
                        </Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              </MoreDetails>
            </>
          )}
        </Panel>
      );
    }
    case "reports": {
      const r = overview.reports;
      if (!r) return null;
      const visible = expanded ? r.items : r.items.slice(0, 4);
      const rest = expanded ? [] : r.items.slice(4);
      return (
        <Panel
          title="Rapports récents"
          href="/reports"
          linkLabel={r.unread > 0 ? `${r.unread} non lu(s)` : "Voir tout"}
        >
          {r.items.length === 0 ? (
            <Empty>Aucun rapport publié.</Empty>
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-line/60">
                {visible.map((item) => (
                  <li key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                    <Link href="/reports" className="group flex items-center gap-3">
                      <span
                        aria-hidden
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
                      >
                        <Icon name="reports" className="h-4 w-4" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[13px] font-semibold text-ink group-hover:text-brand-ink">
                          {item.title}
                        </span>
                        <span className="truncate text-[11px] text-subtle">
                          {REPORT_TYPE_LABELS[item.type]} · {item.author?.name ?? "Système"} ·{" "}
                          {dateTime(item.publishedAt)}
                        </span>
                      </span>
                      <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
              <MoreDetails count={rest.length} label="Rapports précédents">
                <ul className="flex flex-col divide-y divide-line/60">
                  {rest.map((item) => (
                    <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                      <Link
                        href="/reports"
                        className="block truncate text-xs font-medium text-ink hover:text-brand-ink"
                      >
                        {item.title} · {dateTime(item.publishedAt)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </MoreDetails>
            </>
          )}
        </Panel>
      );
    }
    case "kpis":
      return <KpisGoals overview={overview} expanded={expanded} />;
    case "safeguards": {
      const s = overview.safeguards;
      if (!s) return null;
      return (
        <Panel title="Sécurité" href="/safeguards">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-surface-muted/70 p-4">
            <div className="flex items-center gap-3">
              <span
                aria-hidden
                className={cx(
                  "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl",
                  s.systemHalted
                    ? "bg-danger-soft text-danger-ink"
                    : "bg-success-soft text-success-ink",
                )}
              >
                <Icon name={s.systemHalted ? "alert" : "check"} className="h-6 w-6" />
              </span>
              <div>
                <p className="text-sm font-bold text-ink">
                  {s.systemHalted ? "Système à l'arrêt" : "Système actif"}
                </p>
                <p className="text-xs text-muted">Surveillance des garde-fous en temps réel</p>
              </div>
            </div>
            <div className="flex items-center gap-6">
              <div>
                <p className="tabular text-2xl leading-none font-bold text-danger-ink">
                  {s.activeKillSwitches}
                </p>
                <p className="mt-1 text-xs font-medium text-muted">arrêt(s) d&apos;urgence</p>
              </div>
              <div className="border-l border-line pl-6">
                <p className="tabular text-2xl leading-none font-bold text-ink">
                  {s.securityEvents24h}
                </p>
                <p className="mt-1 text-xs font-medium text-muted">événement(s) / 24 h</p>
              </div>
            </div>
          </div>
        </Panel>
      );
    }
    case "budget":
      return <BudgetInflow overview={overview} />;
    case "meetings": {
      const m = overview.meetings;
      if (!m) return null;
      const visible = expanded ? m.items : m.items.slice(0, 3);
      const rest = expanded ? [] : m.items.slice(3);
      return (
        <Panel title="Réunions de direction" href="/meetings">
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge tone="brand">{m.inProgress} en cours</Badge>
            <Badge tone={m.openActions > 0 ? "warning" : "neutral"}>
              {m.openActions} action(s) ouverte(s)
            </Badge>
          </div>
          {m.items.length === 0 ? (
            <Empty>Aucune réunion à venir.</Empty>
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-line/60">
                {visible.map((item) => (
                  <li key={item.id} className="py-2.5 first:pt-1 last:pb-0">
                    <Link href={`/meetings/${item.id}`} className="group flex items-center gap-3">
                      <span
                        aria-hidden
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
                      >
                        <Icon name="clock" className="h-4 w-4" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[13px] font-semibold text-ink group-hover:text-brand-ink">
                          {item.title}
                        </span>
                        <span className="truncate text-[11px] text-subtle">
                          {MEETING_STATUS_LABELS[item.status]} · {item.participants} directeurs ·{" "}
                          {dateTime(item.scheduledAt)}
                        </span>
                      </span>
                      <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
              <MoreDetails count={rest.length} label="Autres réunions">
                <ul className="flex flex-col divide-y divide-line/60">
                  {rest.map((item) => (
                    <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                      <Link
                        href={`/meetings/${item.id}`}
                        className="block truncate text-xs font-medium text-ink hover:text-brand-ink"
                      >
                        {item.title} · {dateTime(item.scheduledAt)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </MoreDetails>
            </>
          )}
        </Panel>
      );
    }
  }
}
