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
  CardBody,
  ChartLegend,
  cx,
  DonutChart,
  Icon,
  type IconName,
  ProgressBar,
  ProgressRing,
  StatCard,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime, kpiTone, number, severityTone, Sparkline } from "./common";

export interface DashboardActions {
  refresh: () => Promise<ActionResult<ExecutiveOverview>>;
  saveLayout: (layout: DashboardLayout) => Promise<ActionResult<{ ok: true }>>;
  resetLayout: () => Promise<ActionResult<{ ok: true }>>;
}

type Entry = DashboardLayout["widgets"][number];

/** Ordre par défaut : l'essentiel d'abord (alertes et validations), puis l'activité, puis le détail. */
const DEFAULT_ORDER: DashboardWidgetId[] = [
  "alerts",
  "approvals",
  "missions",
  "directions",
  "kpis",
  "reports",
  "meetings",
  "budget",
  "safeguards",
];
const FULL_BY_DEFAULT = new Set<DashboardWidgetId>(["directions", "missions"]);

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

export function ExecutiveDashboard({
  initial,
  layout: savedLayout,
  actions,
}: {
  initial: ExecutiveOverview;
  layout: DashboardLayout | null;
  actions: DashboardActions;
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

  /* Bandeau de synthèse : uniquement les indicateurs autorisés par le rôle (sections renvoyées par l'API). */
  const summaryTiles: Array<{
    key: string;
    label: string;
    value: string | number;
    hint?: string;
    icon: IconName;
    tone: "brand" | "accent" | "success" | "warning" | "danger" | "neutral";
  }> = [];
  if (overview.missions) {
    summaryTiles.push({
      key: "missions",
      label: "Missions en cours",
      value: overview.missions.inProgress.length,
      hint:
        overview.missions.overdue > 0 ? `${overview.missions.overdue} en retard` : "sous contrôle",
      icon: "missions",
      tone: "brand",
    });
  }
  if (overview.approvals) {
    summaryTiles.push({
      key: "approvals",
      label: "À valider",
      value: overview.approvals.pending,
      hint: overview.approvals.urgent > 0 ? `${overview.approvals.urgent} urgentes` : "en attente",
      icon: "approvals",
      tone: overview.approvals.pending > 0 ? "accent" : "success",
    });
  }
  if (overview.alerts) {
    summaryTiles.push({
      key: "alerts",
      label: "Alertes actives",
      value: overview.alerts.active,
      hint:
        overview.alerts.critical > 0
          ? `${overview.alerts.critical} critique(s)`
          : "aucune critique",
      icon: "alert",
      tone:
        overview.alerts.critical > 0
          ? "danger"
          : overview.alerts.active > 0
            ? "warning"
            : "success",
    });
  }
  if (overview.kpis) {
    const { onTrack, atRisk, offTrack, noData } = overview.kpis.counts;
    const total = onTrack + atRisk + offTrack + noData;
    summaryTiles.push({
      key: "kpis",
      label: "KPI dans la cible",
      value: `${onTrack}/${total}`,
      hint: offTrack > 0 ? `${offTrack} hors cible` : "trajectoire tenue",
      icon: "performance",
      tone: offTrack > 0 ? "warning" : "success",
    });
  }
  if (overview.budget) {
    const b = overview.budget;
    summaryTiles.push({
      key: "budget",
      label: "Budget IA",
      value: b.percent !== null ? `${Math.round(b.percent)} %` : "—",
      hint: `${number(b.spentUsd, 0)} $ / ${number(b.budgetUsd, 0)} $`,
      icon: "performance",
      tone: b.exceeded ? "danger" : b.warning ? "warning" : "neutral",
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {summaryTiles.length > 0 ? (
        <section aria-label="Vue d'ensemble" className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2 px-1">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />
            <h2 className="text-[11px] font-bold tracking-[0.14em] text-subtle uppercase">
              Vue d&apos;ensemble
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
            {summaryTiles.map((tile, index) => (
              <StatCard
                key={tile.key}
                label={tile.label}
                value={tile.value}
                {...(tile.hint ? { hint: tile.hint } : {})}
                icon={<Icon name={tile.icon} />}
                tone={tile.tone}
                className={
                  summaryTiles.length % 2 === 1 && index === summaryTiles.length - 1
                    ? "col-span-2 lg:col-span-1"
                    : undefined
                }
              />
            ))}
          </div>
        </section>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-subtle">Données du {dateTime(overview.generatedAt)}</p>
        <div className="flex flex-wrap gap-2">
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
              <Button size="sm" variant="secondary" disabled={pending} onClick={refresh}>
                Actualiser
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setDraft(saved)}>
                Personnaliser
              </Button>
            </>
          )}
        </div>
      </div>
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {shown.map((entry) => {
          const index = entries.findIndex((e) => e.id === entry.id);
          return (
            <section
              key={entry.id}
              aria-label={DASHBOARD_WIDGET_LABELS[entry.id]}
              className={entry.size === "full" ? "min-w-0 lg:col-span-2" : "min-w-0"}
            >
              {editing ? (
                <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-dashed border-line-strong bg-surface-muted p-2 text-sm">
                  <span className="font-medium text-ink">{DASHBOARD_WIDGET_LABELS[entry.id]}</span>
                  <span className="ml-auto flex flex-wrap items-center gap-1">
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
              <div className={editing && !entry.visible ? "opacity-40" : ""}>
                <Widget id={entry.id} overview={overview} />
              </div>
            </section>
          );
        })}
      </div>
      {shown.length === 0 ? (
        <Card>
          <CardBody>
            <p className="text-sm text-muted">
              Aucun bloc à afficher. Utilisez « Personnaliser » pour en réactiver, ou vérifiez les
              droits de votre rôle.
            </p>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

const DIRECTION_PALETTE = [
  "#0055ff",
  "#7c3aed",
  "#0d9488",
  "#ff6600",
  "#d9468f",
  "#0ea5e9",
  "#b7791f",
];

const MISSION_STATUS_COLORS: Record<string, string> = {
  draft: "#94a3b8",
  pending: "#ff8533",
  in_progress: "#0055ff",
  awaiting_approval: "#e07f1a",
  validated: "#00a352",
  blocked: "#d41313",
  completed: "#10b981",
  failed: "#e11d48",
  cancelled: "#64748b",
};

const PANEL_STYLES: Record<string, { icon: IconName; tile: string; glow: string }> = {
  "Activité des directions": {
    icon: "directors",
    tile: "bg-brand-soft text-brand-ink ring-brand/15",
    glow: "bg-brand/10",
  },
  Missions: {
    icon: "missions",
    tile: "bg-violet-soft text-violet-ink ring-violet/20",
    glow: "bg-violet/10",
  },
  "Demandes de validation": {
    icon: "approvals",
    tile: "bg-accent-soft text-accent-ink ring-accent/20",
    glow: "bg-accent/10",
  },
  Alertes: {
    icon: "alert",
    tile: "bg-danger-soft text-danger-ink ring-danger/20",
    glow: "bg-danger/10",
  },
  "Rapports récents": {
    icon: "reports",
    tile: "bg-teal-50 text-teal-700 ring-teal-500/20",
    glow: "bg-teal-500/10",
  },
  "Indicateurs clés": {
    icon: "performance",
    tile: "bg-brand-soft text-brand-ink ring-brand/15",
    glow: "bg-brand/10",
  },
  Sécurité: {
    icon: "settings",
    tile: "bg-success-soft text-success-ink ring-success/20",
    glow: "bg-success/10",
  },
  "Budget d'IA du mois": {
    icon: "performance",
    tile: "bg-white/10 text-cyan-200 ring-white/15",
    glow: "bg-cyan-400/20",
  },
  "Réunions de direction": {
    icon: "clock",
    tile: "bg-surface-muted text-muted ring-line",
    glow: "bg-subtle/10",
  },
};

function Panel({
  title,
  href,
  linkLabel = "Voir tout",
  night = false,
  children,
}: {
  title: string;
  href?: string;
  linkLabel?: string;
  night?: boolean;
  children: ReactNode;
}) {
  const style = PANEL_STYLES[title] ?? PANEL_STYLES["Activité des directions"]!;
  return (
    <Card
      interactive
      className={cx(
        "relative h-full overflow-hidden",
        night &&
          "border-0 bg-[linear-gradient(135deg,#0a1c42_0%,#0c2758_52%,#071531_100%)] text-white shadow-[0_28px_64px_-28px_rgb(6_24_58/0.9)]",
      )}
    >
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute -top-16 -right-12 h-44 w-44 rounded-full blur-3xl",
          night ? "bg-cyan-400/25" : style.glow,
        )}
      />
      {night ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-[#2f7bff]/30 blur-3xl"
        />
      ) : null}
      <CardBody className="relative gap-3.5 px-4 py-4 sm:px-5 sm:py-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className={cx(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset [&>svg]:h-[18px] [&>svg]:w-[18px]",
                style.tile,
              )}
            >
              <Icon name={style.icon} />
            </span>
            <h2
              className={cx(
                "truncate text-[15px] font-bold tracking-tight",
                night ? "text-white" : "text-ink",
              )}
            >
              {title}
            </h2>
          </div>
          {href ? (
            <Link
              href={href}
              className={cx(
                "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition",
                night
                  ? "bg-white/10 text-white ring-1 ring-white/15 ring-inset hover:bg-white hover:text-night-900"
                  : "bg-brand-soft text-brand-ink hover:bg-gradient-to-r hover:from-[#0055ff] hover:to-[#2f7bff] hover:text-white",
              )}
            >
              {linkLabel}
              <Icon name="chevron-right" className="h-3 w-3" />
            </Link>
          ) : null}
        </div>
        <div>{children}</div>
      </CardBody>
    </Card>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted">{children}</p>
);

function Widget({ id, overview }: { id: DashboardWidgetId; overview: ExecutiveOverview }) {
  switch (id) {
    case "directions": {
      const items = overview.directions ?? [];
      const maxMissions = Math.max(1, ...items.map((item) => item.activeMissions));
      return (
        <Panel title="Activité des directions" href="/directors">
          {items.length === 0 ? (
            <Empty>Aucune direction.</Empty>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {items.map((d, index) => {
                const color = DIRECTION_PALETTE[index % DIRECTION_PALETTE.length]!;
                return (
                  <li
                    key={d.id}
                    className="flex flex-col gap-2.5 rounded-2xl border border-line/60 bg-surface-muted/50 p-3.5 transition duration-200 ease-premium hover:-translate-y-0.5 hover:border-brand/20 hover:shadow-card motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold text-white shadow-xs"
                          style={{ background: `linear-gradient(135deg, ${color}, ${color}aa)` }}
                        >
                          {d.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-bold text-ink">{d.name}</p>
                          <p className="truncate text-[11px] text-subtle">
                            {d.activeAgents}/{d.agents} directeurs actifs ·{" "}
                            {dateTime(d.lastActivityAt)}
                          </p>
                        </div>
                      </div>
                      <span className="tabular shrink-0 rounded-full bg-surface px-2.5 py-1 text-xs font-bold text-ink shadow-xs">
                        {d.activeMissions}
                        <span className="ml-1 font-medium text-subtle">en cours</span>
                      </span>
                    </div>
                    <BarMeter
                      value={d.activeMissions}
                      max={maxMissions}
                      color={color}
                      label={`Missions en cours — ${d.name}`}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="success">{d.completed30d} terminées (30 j)</Badge>
                      {d.blockedMissions > 0 ? (
                        <Badge tone="danger">{d.blockedMissions} bloquée(s)</Badge>
                      ) : null}
                      {d.openAlerts ? <Badge tone="warning">{d.openAlerts} alerte(s)</Badge> : null}
                      {d.kpisOffTrack ? (
                        <Badge tone="danger">{d.kpisOffTrack} KPI hors cible</Badge>
                      ) : null}
                    </div>
                  </li>
                );
              })}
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
          color: MISSION_STATUS_COLORS[status] ?? "#64748b",
        }));
      const total = Object.values(m.counts).reduce((sum, count) => sum + count, 0);
      return (
        <Panel title="Missions" href="/missions">
          <div className="grid gap-4 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] md:items-start">
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-line/60 bg-surface-muted/50 p-3.5 sm:flex-row">
              <DonutChart
                segments={segments}
                size={124}
                stroke={15}
                ariaLabel={`Répartition des missions : ${
                  segments.map((segment) => `${segment.label} ${segment.value}`).join(", ") ||
                  "aucune"
                }`}
                center={total}
                centerLabel="missions"
              />
              <div className="flex w-full min-w-0 flex-col gap-2">
                {segments.length > 0 ? (
                  <ChartLegend
                    items={segments.map((segment) => ({
                      label: segment.label,
                      value: segment.value,
                      color: segment.color,
                    }))}
                  />
                ) : (
                  <p className="text-xs text-subtle">Aucune mission enregistrée.</p>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {m.overdue > 0 ? <Badge tone="danger">{m.overdue} en retard</Badge> : null}
                  <Badge tone="success">{m.completed7d} terminées sur 7 j</Badge>
                </div>
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              {m.inProgress.length === 0 ? (
                <Empty>Aucune mission en cours.</Empty>
              ) : (
                <ul className="flex flex-col gap-2">
                  {m.inProgress.map((mission) => (
                    <li
                      key={mission.id}
                      className="rounded-2xl border border-line/60 bg-surface-muted/40 p-3 transition hover:border-brand/25 hover:bg-surface hover:shadow-card"
                    >
                      <Link
                        href={`/missions/${mission.reference}`}
                        className="flex flex-col gap-1.5"
                      >
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[13px] font-bold text-ink">
                            {mission.reference} · {mission.title}
                          </span>
                          {mission.overdue ? <Badge tone="danger">En retard</Badge> : null}
                        </span>
                        <span className="text-[11px] text-subtle">
                          {mission.lead ?? "Sans responsable"} · {mission.status} · échéance{" "}
                          {dateTime(mission.dueAt)}
                        </span>
                        <ProgressBar
                          value={mission.progress}
                          label={`Avancement de ${mission.reference}`}
                          showValue
                          tone={mission.overdue ? "danger" : "brand"}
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
          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex items-center gap-2.5 rounded-2xl border border-line/60 bg-surface-muted/50 p-3">
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-ink ring-1 ring-accent/20 ring-inset"
              >
                <Icon name="approvals" className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="tabular text-xl leading-none font-bold text-ink">{a.pending}</p>
                <p className="mt-1 truncate text-[11px] font-medium text-muted">en attente</p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 rounded-2xl border border-line/60 bg-surface-muted/50 p-3">
              <span
                aria-hidden
                className={cx(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset",
                  a.urgent > 0
                    ? "bg-danger-soft text-danger-ink ring-danger/20"
                    : "bg-surface text-subtle ring-line",
                )}
              >
                <Icon name="alert" className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="tabular text-xl leading-none font-bold text-ink">{a.urgent}</p>
                <p className="mt-1 truncate text-[11px] font-medium text-muted">urgente(s)</p>
              </div>
            </div>
          </div>
          {a.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Rien à valider.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col gap-1.5">
              {a.items.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-line/50 bg-surface px-3 py-2.5 text-sm shadow-xs transition hover:border-brand/25"
                >
                  <Link
                    href="/approvals"
                    className="font-semibold text-ink underline-offset-2 hover:text-brand-ink hover:underline"
                  >
                    {item.reference} · {item.title}
                  </Link>
                  <p className="mt-0.5 text-[11px] text-subtle">
                    {item.agent ?? "Système"} · {dateTime(item.createdAt)}
                    {item.urgency ? ` · ${item.urgency}` : ""}
                  </p>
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
        { label: "Critiques", value: a.critical, color: "#d41313" },
        { label: "Avertissements", value: a.warning, color: "#e07f1a" },
        { label: "Autres actives", value: others, color: "#0055ff" },
      ];
      return (
        <Panel title="Alertes" href="/alerts">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3 rounded-2xl border border-line/60 bg-surface-muted/50 p-3">
              <DonutChart
                segments={segments}
                size={92}
                stroke={12}
                ariaLabel={`Alertes actives : ${a.active} dont ${a.critical} critiques et ${a.warning} avertissements`}
                center={a.active}
                centerLabel="actives"
              />
              <ChartLegend
                items={segments.map((segment) => ({
                  label: segment.label,
                  value: segment.value,
                  color: segment.color,
                }))}
              />
            </div>
            <div className="flex flex-wrap gap-1.5 sm:flex-col sm:items-start">
              {a.unqualified > 0 ? <Badge tone="brand">{a.unqualified} à qualifier</Badge> : null}
              {a.escalated > 0 ? <Badge tone="warning">{a.escalated} escaladée(s)</Badge> : null}
              <Badge tone={a.critical > 0 ? "danger" : "neutral"}>{a.critical} critique(s)</Badge>
            </div>
          </div>
          {a.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucune alerte active.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col gap-1.5">
              {a.items.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-line/50 bg-surface px-3 py-2.5 text-sm shadow-xs transition hover:border-brand/25"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={severityTone(item.severity)} dot>
                      {ALERT_SEVERITY_LABELS[item.severity]}
                    </Badge>
                    <Link href="/alerts" className="font-semibold text-ink hover:text-brand-ink">
                      {item.title}
                    </Link>
                  </div>
                  <p className="mt-0.5 text-[11px] text-subtle">
                    {item.agentName ?? "Système"} · {dateTime(item.lastSeenAt)}
                  </p>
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
        <Panel title="Rapports récents" href="/reports">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-subtle">{r.items.length} rapport(s) publié(s)</p>
            {r.unread > 0 ? (
              <Badge tone="brand" dot>
                {r.unread} non lu(s)
              </Badge>
            ) : null}
          </div>
          {r.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucun rapport publié.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {r.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href="/reports"
                    className="flex items-center gap-3 rounded-2xl border border-line/50 bg-surface-muted/40 p-2.5 transition hover:border-brand/25 hover:bg-surface hover:shadow-card"
                  >
                    <span
                      aria-hidden
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-500/20 ring-inset"
                    >
                      <Icon name="reports" className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">
                        {item.title}
                      </span>
                      <span className="block truncate text-[11px] text-subtle">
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
    case "kpis": {
      const k = overview.kpis;
      if (!k) return null;
      const { onTrack, atRisk, offTrack, noData } = k.counts;
      const total = onTrack + atRisk + offTrack + noData;
      const segments = [
        { label: KPI_STATUS_LABELS.on_track, value: onTrack, color: "#00a352" },
        { label: KPI_STATUS_LABELS.at_risk, value: atRisk, color: "#e07f1a" },
        { label: KPI_STATUS_LABELS.off_track, value: offTrack, color: "#d41313" },
        { label: KPI_STATUS_LABELS.no_data, value: noData, color: "#94a3b8" },
      ];
      return (
        <Panel title="Indicateurs clés" href="/performance">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3 rounded-2xl border border-line/60 bg-surface-muted/50 p-3">
              <DonutChart
                segments={segments}
                size={92}
                stroke={12}
                ariaLabel={`Indicateurs : ${onTrack} dans la cible, ${atRisk} à risque, ${offTrack} hors cible, ${noData} sans mesure`}
                center={total > 0 ? `${Math.round((onTrack / total) * 100)} %` : "—"}
                centerLabel="dans la cible"
              />
              <ChartLegend
                className="min-w-0"
                items={segments.map((segment) => ({
                  label: segment.label,
                  value: segment.value,
                  color: segment.color,
                }))}
              />
            </div>
          </div>
          {k.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucun indicateur à signaler.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col gap-1.5">
              {k.items.map((kpi) => {
                const progress = kpi.state.progress;
                const ringTone =
                  kpi.state.status === "on_track"
                    ? "success"
                    : kpi.state.status === "at_risk"
                      ? "warning"
                      : kpi.state.status === "off_track"
                        ? "danger"
                        : "neutral";
                return (
                  <li
                    key={kpi.id}
                    className="flex items-center gap-3 rounded-2xl border border-line/60 bg-surface-muted/40 p-2.5"
                  >
                    <ProgressRing
                      value={progress ?? 0}
                      label={`Avancement de ${kpi.name}`}
                      size={44}
                      stroke={5}
                      tone={ringTone}
                    >
                      {progress !== null ? `${Math.round(progress)}%` : "—"}
                    </ProgressRing>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold text-ink">{kpi.name}</p>
                      <p className="truncate text-[11px] text-subtle">{kpi.owner}</p>
                    </div>
                    {kpi.series.length >= 2 ? (
                      <span className="hidden shrink-0 sm:block">
                        <Sparkline
                          values={kpi.series.map((point) => point.value)}
                          width={64}
                          height={26}
                          label={`Tendance de ${kpi.name}`}
                        />
                      </span>
                    ) : null}
                    <div className="shrink-0 text-right">
                      <Badge tone={kpiTone(kpi.state.status)} dot>
                        {KPI_STATUS_LABELS[kpi.state.status]}
                      </Badge>
                      <p className="mt-1 text-[11px] text-subtle">
                        {kpi.latest ? number(kpi.latest.value) : "—"} / {number(kpi.targetValue)}{" "}
                        {kpi.unit}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      );
    }
    case "safeguards": {
      const s = overview.safeguards;
      if (!s) return null;
      return (
        <Panel title="Sécurité" href="/safeguards">
          <div className="flex flex-col gap-3">
            <div
              className={cx(
                "flex items-center gap-3 rounded-2xl border p-3.5",
                s.systemHalted
                  ? "border-danger/30 bg-danger-soft/60"
                  : "border-success/25 bg-success-soft/50",
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white",
                  s.systemHalted ? "bg-danger" : "bg-success",
                )}
              >
                <Icon name={s.systemHalted ? "alert" : "check"} className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">
                  {s.systemHalted ? "Système à l'arrêt" : "Système actif"}
                </p>
                <p className="text-[11px] text-muted">Surveillance des garde-fous en temps réel</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl border border-line/60 bg-surface-muted/50 p-3">
                <p className="tabular text-xl leading-none font-bold text-ink">
                  {s.activeKillSwitches}
                </p>
                <p className="mt-1 text-[11px] font-medium text-muted">arrêt(s) d&apos;urgence</p>
              </div>
              <div className="rounded-2xl border border-line/60 bg-surface-muted/50 p-3">
                <p className="tabular text-xl leading-none font-bold text-ink">
                  {s.securityEvents24h}
                </p>
                <p className="mt-1 text-[11px] font-medium text-muted">
                  événement(s) sécurité / 24 h
                </p>
              </div>
            </div>
          </div>
        </Panel>
      );
    }
    case "budget": {
      const b = overview.budget;
      if (!b) return null;
      return (
        <Panel title="Budget d'IA du mois" href="/operations" linkLabel="Détail" night>
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-4">
              {b.percent !== null ? (
                <ProgressRing
                  value={b.percent}
                  label="Budget d'IA consommé"
                  tone={b.exceeded ? "danger" : b.warning ? "warning" : "cyan"}
                  variant="onDark"
                  size={106}
                  stroke={10}
                />
              ) : null}
              <div className="flex min-w-0 flex-col gap-1.5">
                <p className="tabular text-[30px] leading-none font-bold tracking-tight text-white">
                  {number(b.spentUsd, 2)} $
                </p>
                <p className="text-xs text-blue-200/80">
                  sur un budget de {number(b.budgetUsd, 0)} $
                </p>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 ring-1 ring-white/10 ring-inset">
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
                  {b.percent !== null
                    ? `Seuil d'alerte à ${b.alertPercent} %`
                    : "Enveloppe mensuelle"}
                </span>
              </div>
            </div>
            {b.percent !== null ? (
              <div className="h-2.5 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#22d3ee] to-[#3b82f6]"
                  style={{ width: `${Math.min(100, Math.max(0, b.percent))}%` }}
                />
              </div>
            ) : null}
            {b.exceeded ? (
              <p className="rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-medium text-rose-100">
                Budget dépassé{b.hardStop ? " : les appels sont bloqués." : "."}
              </p>
            ) : b.warning ? (
              <p className="rounded-xl bg-amber-400/15 px-3 py-2 text-xs font-medium text-amber-100">
                Seuil d&apos;alerte ({b.alertPercent} %) atteint.
              </p>
            ) : null}
          </div>
        </Panel>
      );
    }
    case "meetings": {
      const m = overview.meetings;
      if (!m) return null;
      return (
        <Panel title="Réunions de direction" href="/meetings">
          <div className="flex flex-wrap gap-2">
            <Badge tone="brand">{m.inProgress} en cours</Badge>
            <Badge tone={m.openActions > 0 ? "warning" : "neutral"}>
              {m.openActions} action(s) ouverte(s)
            </Badge>
          </div>
          {m.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucune réunion à venir.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {m.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/meetings/${item.id}`}
                    className="flex items-center gap-3 rounded-2xl border border-line/50 bg-surface-muted/40 p-2.5 transition hover:border-brand/25 hover:bg-surface hover:shadow-card"
                  >
                    <span
                      aria-hidden
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-soft text-violet-ink ring-1 ring-violet/20 ring-inset"
                    >
                      <Icon name="clock" className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">
                        {item.title}
                      </span>
                      <span className="block truncate text-[11px] text-subtle">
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
