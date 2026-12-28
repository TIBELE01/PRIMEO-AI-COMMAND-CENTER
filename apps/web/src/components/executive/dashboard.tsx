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
  AreaChart,
  Badge,
  BarMeter,
  Button,
  Card,
  cx,
  ChartLegend,
  ColumnChart,
  DonutChart,
  DualLineChart,
  Icon,
  ProgressRing,
  StatCard,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime, kpiTone, number, severityTone } from "./common";

export interface DashboardActions {
  refresh: () => Promise<ActionResult<ExecutiveOverview>>;
  saveLayout: (layout: DashboardLayout) => Promise<ActionResult<{ ok: true }>>;
  resetLayout: () => Promise<ActionResult<{ ok: true }>>;
}

type Entry = DashboardLayout["widgets"][number];

/**
 * Ordre par défaut composé comme le bento des maquettes de référence :
 *  - « Budget IA » façon Inflow (barres navy/cyan) à gauche + « Indicateurs clés » façon Goals à droite ;
 *  - « Missions » (donut 2 tons + légende carrée) à gauche + « Directions » façon Top 10 à droite ;
 *  - trois cartes tierces (Alertes, Validations, Réunions), puis deux demi-largeurs (Rapports, Sécurité).
 */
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

type TileTone = "brand" | "accent" | "success" | "warning" | "danger" | "neutral";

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

  // 4 cartes « Over View » : 3 tuiles menthe (#DCEFE7) + 4e carte alerte rosée (#FDF6F6 / #F8DDDD),
  // strictement comme « Inventory Management ».
  const mintTiles: Array<{
    key: string;
    label: string;
    value: string | number;
    icon: "missions" | "approvals" | "performance" | "settings";
  }> = [];
  if (overview.missions) {
    mintTiles.push({
      key: "missions",
      label: "Missions en cours",
      value: overview.missions.inProgress.length,
      icon: "missions",
    });
  }
  if (overview.approvals) {
    mintTiles.push({
      key: "approvals",
      label: "À valider",
      value: overview.approvals.pending,
      icon: "approvals",
    });
  }
  if (overview.kpis) {
    const { onTrack, atRisk, offTrack, noData } = overview.kpis.counts;
    mintTiles.push({
      key: "kpis",
      label: "KPI dans la cible",
      value: `${onTrack}/${onTrack + atRisk + offTrack + noData}`,
      icon: "performance",
    });
  }
  if (overview.budget) {
    mintTiles.push({
      key: "budget",
      label: "Budget IA consommé",
      value: overview.budget.percent !== null ? `${Math.round(overview.budget.percent)} %` : "—",
      icon: "performance",
    });
  }
  if (overview.directions) {
    mintTiles.push({
      key: "directions",
      label: "Directions actives",
      value: overview.directions.filter((d) => d.activeAgents > 0).length,
      icon: "settings",
    });
  }
  const summaryTiles: Array<{
    key: string;
    label: string;
    value: string | number;
    icon: "missions" | "approvals" | "performance" | "settings" | "alert";
    tone: TileTone;
  }> = mintTiles
    .slice(0, overview.alerts ? 3 : 4)
    .map((tile) => ({ ...tile, tone: "success" as const }));
  if (overview.alerts) {
    summaryTiles.push({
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
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5 pt-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-[19px] leading-tight font-bold tracking-[-0.015em] text-ink sm:text-[21px]">
            Over View
          </h1>
          <span className="sr-only">
            {firstName ? ` — Tableau de bord de ${firstName}` : " — Tableau de bord"}
          </span>
          <span className="text-xs text-muted">{heroDate(overview.generatedAt)}</span>
          {statusLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted shadow-xs">
              <span
                aria-hidden
                className={cx("h-1.5 w-1.5 rounded-full", halted ? "bg-danger" : "bg-[#2f6b4f]")}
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

      {summaryTiles.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4 lg:gap-4">
          {summaryTiles.map((tile) => (
            <StatCard
              key={tile.key}
              label={tile.label}
              value={tile.value}
              icon={<Icon name={tile.icon} />}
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

const NAVY = "#2e4e62";
const SLATE = "#c6d4dd";
const CYAN = "#26c6da";
const SALMON = "#e28c7b";
const ROYAL = "#4a6fe3";
const LAVENDER = "#a9bbd9";

const MISSION_STATUS_COLORS: Record<string, string> = {
  draft: LAVENDER,
  pending: SALMON,
  in_progress: NAVY,
  awaiting_approval: ROYAL,
  validated: "#2f6b4f",
  blocked: "#c05338",
  completed: "#1597b8",
  failed: "#b11010",
  cancelled: SLATE,
};

/** Carte blanche épurée des maquettes : simple titre gras en casse normale, lien discret à droite. */
function Panel({
  title,
  href,
  linkLabel = "Voir tout",
  dark = false,
  children,
}: {
  title: string;
  href?: string;
  linkLabel?: string;
  dark?: boolean;
  children: ReactNode;
}) {
  return (
    <Card
      className={cx(
        "h-full overflow-hidden",
        dark && "bg-gradient-to-b from-[#07273e] to-[#0a324f] text-white",
      )}
    >
      <div className="flex h-full flex-col px-4 pt-4 pb-4 sm:px-5 sm:pt-5 sm:pb-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2
            className={cx(
              "truncate text-[15px] font-bold tracking-[-0.01em] sm:text-base",
              dark ? "text-white" : "text-ink",
            )}
          >
            {title}
          </h2>
          {href ? (
            <Link
              href={href}
              className={cx(
                "inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full px-2.5 text-xs font-semibold transition",
                dark
                  ? "text-[#b9d6e8] hover:bg-white/10 hover:text-white"
                  : "text-[#2e5468] hover:bg-surface-muted",
              )}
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

/**
 * Carte « Budget d'IA » façon « Inflow » (maquette 2) : onglets pilule cyan pâle (#A9DDF0),
 * histogramme navy à sommets arrondis avec barres cyan surlignées et valeurs au-dessus.
 * Onglets supplémentaires pour les séries réelles des KPI les plus actifs.
 */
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
                      ? "bg-[#a9ddf0] font-bold text-[#142a3e]"
                      : "text-muted hover:bg-white/60 hover:text-ink",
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
            <ColumnChart
              values={activeKpi.series.map((point) => point.value)}
              labels={activeKpi.series.map((point) => shortDate(point.at))}
              height={215}
              highlightCount={3}
              label={`Histogramme de ${activeKpi.name}`}
              formatValue={(value) => `${number(value)}`}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-xs font-medium text-muted">Dépensé ce mois-ci</span>
                <p className="tabular text-[32px] leading-none font-bold tracking-[-0.03em] text-ink">
                  {number(b.spentUsd, 2)} $
                </p>
                <p className="text-xs text-muted">
                  sur {number(b.budgetUsd, 0)} $ de budget mensuel
                </p>
              </div>
              <div className="flex items-center gap-3">
                <ProgressRing
                  value={b.percent ?? 0}
                  label="Budget d'IA consommé"
                  tone={b.exceeded ? "danger" : b.warning ? "warning" : "cyan"}
                  size={68}
                  stroke={8}
                />
              </div>
            </div>

            <ColumnChart
              values={budgetBars.map((item) => item.value)}
              labels={budgetBars.map((item) => item.label)}
              height={195}
              highlightCount={1}
              label="Consommation et enveloppe du budget mensuel d'IA en dollars"
              formatValue={(value) => `${number(value, 0)} $`}
            />

            <div className="flex flex-col gap-2">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#e6eef2]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2ad4e8] to-[#2f6fe4]"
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

/** Indicateurs clés : mini-courbe cyan sur fond clair + comparaison 2 courbes marine/saumon + lignes « Goals ». */
function KpisGoals({ overview, expanded }: { overview: ExecutiveOverview; expanded: boolean }) {
  const k = overview.kpis;
  if (!k) return null;
  const { onTrack, atRisk, offTrack, noData } = k.counts;
  const total = onTrack + atRisk + offTrack + noData;
  const withSeries = k.items.filter((item) => item.series.length >= 2);
  const pair = withSeries.slice(0, 2);
  const segments = [
    { label: KPI_STATUS_LABELS.on_track, value: onTrack, color: NAVY },
    { label: KPI_STATUS_LABELS.at_risk, value: atRisk, color: CYAN },
    { label: KPI_STATUS_LABELS.off_track, value: offTrack, color: SALMON },
    { label: KPI_STATUS_LABELS.no_data, value: noData, color: SLATE },
  ];

  return (
    <Panel title="Indicateurs clés" href="/performance">
      <div className="flex flex-col gap-4">
        {/* Carte sombre « Balance » : montant très gras, mini-anneau %, courbe cyan lissée à petits points */}
        {withSeries[0] ? (
          <div className="overflow-hidden rounded-2xl bg-gradient-to-b from-[#07273e] to-[#0a324f] p-4 text-white">
            <div className="mb-2 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-[#b9d6e8]">{withSeries[0].name}</p>
                <p className="tabular mt-1 text-[28px] leading-none font-bold tracking-[-0.03em] text-white">
                  {withSeries[0].latest ? number(withSeries[0].latest.value) : "—"}{" "}
                  <span className="text-sm font-medium text-[#8fb0c5]">{withSeries[0].unit}</span>
                </p>
              </div>
              {withSeries[0].state.progress !== null ? (
                <ProgressRing
                  value={withSeries[0].state.progress}
                  label={`Progression de ${withSeries[0].name}`}
                  variant="onDark"
                  size={52}
                  stroke={6}
                />
              ) : null}
            </div>
            <AreaChart
              values={withSeries[0].series.map((point) => point.value)}
              height={120}
              variant="onDark"
              label={`Tendance de ${withSeries[0].name}`}
            />
          </div>
        ) : (
          <div className="flex items-center gap-4 rounded-2xl bg-surface-muted/60 p-3">
            <DonutChart
              segments={segments}
              size={96}
              stroke={12}
              ariaLabel={`Indicateurs : ${onTrack} dans la cible, ${atRisk} à risque, ${offTrack} hors cible, ${noData} sans mesure`}
              center={total > 0 ? `${Math.round((onTrack / total) * 100)} %` : "—"}
              centerLabel="en cible"
            />
            <ChartLegend
              className="min-w-0 flex-1"
              items={segments.map((segment) => ({
                label: segment.label,
                value: segment.value,
                color: segment.color,
              }))}
            />
          </div>
        )}

        {pair.length === 2 ? (
          <div className="rounded-2xl bg-surface-muted/45 p-3">
            <p className="mb-1 truncate text-[11px] font-semibold text-muted">
              {pair[0]!.name} vs {pair[1]!.name}
            </p>
            <DualLineChart
              series={[
                {
                  label: pair[0]!.name,
                  values: pair[0]!.series.map((point) => point.value),
                  color: NAVY,
                },
                {
                  label: pair[1]!.name,
                  values: pair[1]!.series.map((point) => point.value),
                  color: SALMON,
                  badgeColor: "#c05338",
                },
              ]}
              labels={pair[0]!.series.map((point) => shortDate(point.at))}
              height={170}
              label={`Comparaison de ${pair[0]!.name} et ${pair[1]!.name}`}
            />
          </div>
        ) : null}

        {k.items.length === 0 ? (
          <Empty>Aucun indicateur à signaler.</Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {(expanded ? k.items : k.items.slice(0, 4)).map((kpi) => {
              const progress = kpi.state.progress;
              const barColor =
                kpi.state.status === "on_track"
                  ? "#17324d"
                  : kpi.state.status === "at_risk"
                    ? "#26c6da"
                    : kpi.state.status === "off_track"
                      ? "#e28c7b"
                      : "#93a9bf";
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
                        color={barColor}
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
      const shownItems = expanded ? items : items.slice(0, 10);
      return (
        <Panel title="Activité des directions" href="/directors">
          {items.length === 0 ? (
            <Empty>Aucune direction.</Empty>
          ) : (
            <ul className="flex flex-col gap-3">
              {shownItems.map((d) => (
                <li key={d.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate font-medium text-muted">{d.name}</span>
                    <span className="tabular shrink-0 text-sm font-bold text-ink">
                      {d.activeMissions}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <BarMeter
                        value={d.activeMissions}
                        max={maxMissions}
                        color={NAVY}
                        size="sm"
                        label={`Missions en cours — ${d.name}`}
                      />
                    </div>
                    <span className="w-24 shrink-0 text-right text-[10.5px] text-subtle">
                      {d.activeAgents}/{d.agents} actifs
                    </span>
                  </div>
                  {d.blockedMissions > 0 || (d.openAlerts ?? 0) > 0 || (d.kpisOffTrack ?? 0) > 0 ? (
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
          color: MISSION_STATUS_COLORS[status] ?? "#93a9bf",
        }));
      const total = Object.values(m.counts).reduce((sum, count) => sum + count, 0);
      // Donut à dominante marine 2 tons façon « Inventory Values » : part terminées / en cours ou par statut.
      const donutSegments =
        segments.length >= 2
          ? segments
          : [
              { label: "En cours", value: m.inProgress.length, color: NAVY },
              { label: "Terminées (7 j)", value: m.completed7d, color: SLATE },
            ];
      return (
        <Panel title="Missions" href="/missions">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
            <div className="flex flex-col gap-4">
              {/* Bloc « No of users » : tuile #E9EFF4 icône navy + gros chiffre */}
              <div className="flex items-center gap-3.5 rounded-2xl bg-surface-muted/70 p-3.5">
                <span
                  aria-hidden
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#e9eff4] text-[#1b3b4f]"
                >
                  <Icon name="missions" className="h-6 w-6" />
                </span>
                <div>
                  <p className="tabular text-[26px] leading-none font-bold text-ink">{total}</p>
                  <p className="mt-1 text-xs font-medium text-muted">missions suivies</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line/40 p-3.5">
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
                  <ChartLegend
                    className="min-w-32 flex-1"
                    items={donutSegments.map((segment) => ({
                      label: segment.label,
                      value: segment.value,
                      color: segment.color,
                    }))}
                  />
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
                <ul className="flex flex-col divide-y divide-line/40">
                  {(expanded ? m.inProgress : m.inProgress.slice(0, 5)).map((mission) => (
                    <li key={mission.id} className="py-3 first:pt-0 last:pb-0">
                      <Link
                        href={`/missions/${mission.reference}`}
                        className="group flex flex-col gap-2"
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="min-w-0 text-[13px] leading-snug font-semibold text-ink group-hover:text-brand-ink">
                            <span className="mr-1.5 text-xs font-semibold text-[#2e5468]">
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
                          <span className="tabular shrink-0 font-semibold text-muted">
                            {Math.round(mission.progress)} %
                          </span>
                        </span>
                        <BarMeter
                          value={mission.progress}
                          color={mission.overdue ? "#d41313" : NAVY}
                          size="sm"
                          label={`Avancement de ${mission.reference}`}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>
      );
    }
    case "approvals": {
      const a = overview.approvals;
      if (!a) return null;
      return (
        <Panel title="Demandes de validation" href="/approvals">
          <div className="flex items-center gap-5 rounded-2xl bg-surface-muted/60 p-3.5">
            <div className="flex items-center gap-3">
              <span
                aria-hidden
                className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#dcefe7] text-[#2f6b4f]"
              >
                <Icon name="approvals" className="h-5 w-5" />
              </span>
              <div>
                <p className="tabular text-2xl leading-none font-bold text-ink">{a.pending}</p>
                <p className="mt-1 text-xs font-medium text-muted">en attente</p>
              </div>
            </div>
            <div className="flex items-center gap-3 border-l border-line pl-5">
              <div>
                <p className="tabular text-2xl leading-none font-bold text-ink">{a.urgent}</p>
                <p className="mt-1 text-xs font-medium text-muted">urgente(s)</p>
              </div>
            </div>
          </div>
          {a.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Rien à valider.</Empty>
            </div>
          ) : (
            <ul className="mt-2 flex flex-col divide-y divide-line/40">
              {(expanded ? a.items : a.items.slice(0, 4)).map((item) => (
                <li key={item.id} className="py-2.5 first:pt-2 last:pb-0">
                  <Link href="/approvals" className="group flex items-center justify-between gap-3">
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
                      className="h-4 w-4 shrink-0 text-subtle group-hover:text-ink"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      );
    }
    case "alerts": {
      const a = overview.alerts;
      if (!a) return null;
      const others = Math.max(0, a.active - a.critical - a.warning);
      const segments = [
        { label: "Critiques", value: a.critical, color: "#17324d" },
        { label: "Avertissements", value: a.warning, color: CYAN },
        { label: "Autres actives", value: others, color: ROYAL },
      ];
      return (
        <Panel title="Alertes" href="/alerts">
          <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-surface-muted/50 p-3.5">
            <DonutChart
              segments={segments}
              size={102}
              stroke={14}
              ariaLabel={`Alertes actives : ${a.active} dont ${a.critical} critiques et ${a.warning} avertissements`}
              center={a.active}
              centerLabel="actives"
            />
            <div className="flex min-w-36 flex-1 flex-col gap-2.5">
              <ChartLegend
                items={segments.map((segment) => ({
                  label: segment.label,
                  value: segment.value,
                  color: segment.color,
                }))}
              />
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
            <ul className="mt-2 flex flex-col divide-y divide-line/40">
              {(expanded ? a.items : a.items.slice(0, 4)).map((item) => (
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
          )}
        </Panel>
      );
    }
    case "reports": {
      const r = overview.reports;
      if (!r) return null;
      return (
        <Panel
          title="Rapports récents"
          href="/reports"
          linkLabel={r.unread > 0 ? `${r.unread} non lu(s)` : "Voir tout"}
        >
          {r.items.length === 0 ? (
            <Empty>Aucun rapport publié.</Empty>
          ) : (
            <ul className="flex flex-col divide-y divide-line/40">
              {(expanded ? r.items : r.items.slice(0, 5)).map((item) => (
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
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span
                aria-hidden
                className={cx(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl",
                  s.systemHalted ? "bg-danger-soft text-danger-ink" : "bg-[#dcefe7] text-[#2f6b4f]",
                )}
              >
                <Icon name={s.systemHalted ? "alert" : "check"} className="h-5 w-5" />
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
                <p className="tabular text-2xl leading-none font-bold text-ink">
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
            <ul className="flex flex-col divide-y divide-line/40">
              {(expanded ? m.items : m.items.slice(0, 4)).map((item) => (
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
          )}
        </Panel>
      );
    }
  }
}
