"use client";

import {
  ALERT_SEVERITY_LABELS,
  DASHBOARD_WIDGET_LABELS,
  DASHBOARD_WIDGETS,
  KPI_STATUS_LABELS,
  MEETING_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  type DashboardLayout,
  type DashboardWidgetId,
  type ExecutiveOverview,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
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
import { dateTime, kpiTone, number, severityTone } from "./common";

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
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5 lg:gap-4">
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

const PANEL_ICONS: Record<string, { icon: IconName; tile: string; glow: string }> = {
  "Activité des directions": {
    icon: "directors",
    tile: "bg-gradient-to-br from-[#0055ff] to-[#4f8cff] text-white shadow-brand",
    glow: "bg-brand/10",
  },
  Missions: {
    icon: "missions",
    tile: "bg-gradient-to-br from-[#7c3aed] to-[#a78bfa] text-white shadow-[0_10px_22px_-10px_rgb(124_58_237/0.65)]",
    glow: "bg-violet/10",
  },
  "Demandes de validation": {
    icon: "approvals",
    tile: "bg-gradient-to-br from-[#ff6600] to-[#ff9a4d] text-white shadow-[0_10px_22px_-10px_rgb(255_102_0/0.65)]",
    glow: "bg-accent/10",
  },
  Alertes: {
    icon: "alert",
    tile: "bg-gradient-to-br from-[#d41313] to-[#fb7185] text-white shadow-[0_10px_22px_-10px_rgb(212_19_19/0.6)]",
    glow: "bg-danger/10",
  },
  "Rapports récents": {
    icon: "reports",
    tile: "bg-gradient-to-br from-[#0d9488] to-[#2dd4bf] text-white shadow-[0_10px_22px_-10px_rgb(13_148_136/0.6)]",
    glow: "bg-teal-500/10",
  },
  "Indicateurs clés": {
    icon: "performance",
    tile: "bg-gradient-to-br from-[#0055ff] to-[#22d3ee] text-white shadow-brand",
    glow: "bg-brand/10",
  },
  Sécurité: {
    icon: "settings",
    tile: "bg-gradient-to-br from-[#00a352] to-[#34d399] text-white shadow-[0_10px_22px_-10px_rgb(0_163_82/0.6)]",
    glow: "bg-success/10",
  },
  "Budget d'IA du mois": {
    icon: "performance",
    tile: "bg-gradient-to-br from-[#e07f1a] to-[#fbbf24] text-white shadow-[0_10px_22px_-10px_rgb(224_127_26/0.6)]",
    glow: "bg-warning/10",
  },
  "Réunions de direction": {
    icon: "clock",
    tile: "bg-gradient-to-br from-[#475569] to-[#94a3b8] text-white shadow-[0_10px_22px_-10px_rgb(71_85_105/0.55)]",
    glow: "bg-subtle/10",
  },
};

function Panel({
  title,
  href,
  linkLabel = "Voir tout",
  children,
}: {
  title: string;
  href?: string;
  linkLabel?: string;
  children: ReactNode;
}) {
  const style = PANEL_ICONS[title] ?? PANEL_ICONS["Activité des directions"]!;
  return (
    <Card interactive className="relative h-full overflow-hidden">
      <span
        aria-hidden
        className={`pointer-events-none absolute -top-14 -right-10 h-36 w-36 rounded-full blur-3xl ${style.glow}`}
      />
      <CardBody className="relative gap-3 px-4 py-4 sm:px-5 sm:py-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl [&>svg]:h-[18px] [&>svg]:w-[18px] ${style.tile}`}
            >
              <Icon name={style.icon} />
            </span>
            <h2 className="truncate text-[15px] font-bold tracking-tight text-ink">{title}</h2>
          </div>
          {href ? (
            <Link
              href={href}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11.5px] font-semibold text-brand-ink transition hover:bg-gradient-to-r hover:from-[#0055ff] hover:to-[#2f7bff] hover:text-white"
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
      return (
        <Panel title="Activité des directions" href="/directors">
          {items.length === 0 ? (
            <Empty>Aucune direction.</Empty>
          ) : (
            <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((d, index) => (
                <li
                  key={d.id}
                  className="relative overflow-hidden rounded-2xl border border-line/60 bg-gradient-to-br from-surface-muted/80 to-surface p-3 ps-4 transition duration-200 ease-premium hover:-translate-y-0.5 hover:shadow-card-hover motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <span
                    aria-hidden
                    className="absolute inset-y-3 left-0 w-1 rounded-full"
                    style={{
                      backgroundColor: [
                        "#0055ff",
                        "#ff6600",
                        "#7c3aed",
                        "#0d9488",
                        "#d9468f",
                        "#0ea5e9",
                        "#b7791f",
                      ][index % 7],
                    }}
                  />
                  <p className="text-[13px] font-bold text-ink">{d.name}</p>
                  <p className="mt-0.5 text-[11px] text-subtle">
                    {d.activeAgents}/{d.agents} directeurs actifs · {dateTime(d.lastActivityAt)}
                  </p>
                  <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    <Badge tone="brand">{d.activeMissions} en cours</Badge>
                    <Badge tone="success">{d.completed30d} terminées (30 j)</Badge>
                    {d.blockedMissions > 0 ? (
                      <Badge tone="danger">{d.blockedMissions} bloquée(s)</Badge>
                    ) : null}
                    {d.openAlerts ? <Badge tone="warning">{d.openAlerts} alerte(s)</Badge> : null}
                    {d.kpisOffTrack ? (
                      <Badge tone="danger">{d.kpisOffTrack} KPI hors cible</Badge>
                    ) : null}
                  </p>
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
      return (
        <Panel title="Missions" href="/missions">
          <p className="flex flex-wrap gap-2 text-xs">
            {Object.entries(m.counts).map(([status, count]) => (
              <Badge key={status} tone="neutral">
                {count} {status}
              </Badge>
            ))}
            {m.overdue > 0 ? <Badge tone="danger">{m.overdue} en retard</Badge> : null}
            <Badge tone="success">{m.completed7d} terminées sur 7 j</Badge>
          </p>
          {m.inProgress.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucune mission en cours.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {m.inProgress.map((mission) => (
                <li key={mission.id} className="py-2">
                  <Link href={`/missions/${mission.reference}`} className="flex flex-col gap-1">
                    <span className="text-sm font-medium text-ink">
                      {mission.reference} · {mission.title}{" "}
                      {mission.overdue ? <Badge tone="danger">En retard</Badge> : null}
                    </span>
                    <span className="text-xs text-subtle">
                      {mission.lead ?? "Sans responsable"} · {mission.status} · échéance{" "}
                      {dateTime(mission.dueAt)}
                    </span>
                    <span className="max-w-xs">
                      <ProgressBar
                        value={mission.progress}
                        label={`Avancement de ${mission.reference}`}
                        showValue
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      );
    }
    case "approvals": {
      const a = overview.approvals;
      if (!a) return null;
      return (
        <Panel title="Demandes de validation" href="/approvals">
          <p className="flex gap-2 text-xs">
            <Badge tone={a.pending > 0 ? "warning" : "success"}>{a.pending} en attente</Badge>
            {a.urgent > 0 ? <Badge tone="danger">{a.urgent} urgente(s)</Badge> : null}
          </p>
          {a.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Rien à valider.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {a.items.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <Link
                    href="/approvals"
                    className="font-medium text-ink underline-offset-2 hover:underline"
                  >
                    {item.reference} · {item.title}
                  </Link>
                  <p className="text-xs text-subtle">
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
      return (
        <Panel title="Alertes" href="/alerts">
          <p className="flex flex-wrap gap-2 text-xs">
            <Badge tone={a.critical > 0 ? "danger" : "neutral"}>{a.critical} critique(s)</Badge>
            <Badge tone={a.warning > 0 ? "warning" : "neutral"}>{a.warning} avertissement(s)</Badge>
            {a.unqualified > 0 ? <Badge tone="brand">{a.unqualified} à qualifier</Badge> : null}
            {a.escalated > 0 ? <Badge tone="warning">{a.escalated} escaladée(s)</Badge> : null}
          </p>
          {a.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucune alerte active.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {a.items.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <Badge tone={severityTone(item.severity)} dot>
                    {ALERT_SEVERITY_LABELS[item.severity]}
                  </Badge>{" "}
                  <Link href="/alerts" className="font-medium text-ink hover:underline">
                    {item.title}
                  </Link>
                  <p className="text-xs text-subtle">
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
          {r.unread > 0 ? (
            <p className="text-xs">
              <Badge tone="brand" dot>
                {r.unread} non lu(s)
              </Badge>
            </p>
          ) : null}
          {r.items.length === 0 ? (
            <Empty>Aucun rapport publié.</Empty>
          ) : (
            <ul className="mt-2 flex flex-col divide-y divide-line">
              {r.items.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <Link href="/reports" className="font-medium text-ink hover:underline">
                    {item.title}
                  </Link>
                  <p className="text-xs text-subtle">
                    {REPORT_TYPE_LABELS[item.type]} · {item.author?.name ?? "Système"} ·{" "}
                    {dateTime(item.publishedAt)}
                  </p>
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
      return (
        <Panel title="Indicateurs clés" href="/performance">
          <p className="flex flex-wrap gap-2 text-xs">
            <Badge tone="success">{k.counts.onTrack} dans la cible</Badge>
            <Badge tone="warning">{k.counts.atRisk} à risque</Badge>
            <Badge tone="danger">{k.counts.offTrack} hors cible</Badge>
            <Badge tone="neutral">{k.counts.noData} sans mesure</Badge>
          </p>
          {k.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucun indicateur à signaler.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {k.items.map((kpi) => (
                <li key={kpi.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>
                    <span className="font-medium text-ink">{kpi.name}</span>
                    <span className="block text-xs text-subtle">{kpi.owner}</span>
                  </span>
                  <span className="text-right">
                    <Badge tone={kpiTone(kpi.state.status)} dot>
                      {KPI_STATUS_LABELS[kpi.state.status]}
                    </Badge>
                    <span className="block text-xs text-subtle">
                      {kpi.latest ? number(kpi.latest.value) : "—"} / {number(kpi.targetValue)}{" "}
                      {kpi.unit}
                    </span>
                  </span>
                </li>
              ))}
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
          <p className="flex flex-wrap gap-2 text-xs">
            <Badge tone={s.systemHalted ? "danger" : "success"} dot>
              {s.systemHalted ? "Système à l'arrêt" : "Système actif"}
            </Badge>
            <Badge tone={s.activeKillSwitches > 0 ? "warning" : "neutral"}>
              {s.activeKillSwitches} arrêt(s) d&apos;urgence
            </Badge>
            <Badge tone={s.securityEvents24h > 0 ? "warning" : "neutral"}>
              {s.securityEvents24h} événement(s) de sécurité / 24 h
            </Badge>
          </p>
        </Panel>
      );
    }
    case "budget": {
      const b = overview.budget;
      if (!b) return null;
      return (
        <Panel title="Budget d'IA du mois" href="/operations" linkLabel="Détail">
          <div className="flex items-center gap-4">
            {b.percent !== null ? (
              <ProgressRing
                value={b.percent}
                label="Budget d'IA consommé"
                tone={b.exceeded ? "danger" : b.warning ? "warning" : "success"}
                size={72}
                stroke={8}
              />
            ) : null}
            <div className="flex min-w-0 flex-col gap-1">
              <p className="tabular text-2xl leading-none font-bold tracking-tight text-ink">
                {number(b.spentUsd, 2)} ${" "}
                <span className="text-sm font-medium text-subtle">
                  / {number(b.budgetUsd, 0)} $
                </span>
              </p>
              {b.exceeded ? (
                <p className="text-xs font-medium text-danger">
                  Budget dépassé{b.hardStop ? " : les appels sont bloqués." : "."}
                </p>
              ) : b.warning ? (
                <p className="text-xs text-muted">
                  Seuil d&apos;alerte ({b.alertPercent} %) atteint.
                </p>
              ) : (
                <p className="text-xs text-subtle">Consommation du mois en cours</p>
              )}
            </div>
          </div>
        </Panel>
      );
    }
    case "meetings": {
      const m = overview.meetings;
      if (!m) return null;
      return (
        <Panel title="Réunions de direction" href="/meetings">
          <p className="flex gap-2 text-xs">
            <Badge tone="brand">{m.inProgress} en cours</Badge>
            <Badge tone={m.openActions > 0 ? "warning" : "neutral"}>
              {m.openActions} action(s) ouverte(s)
            </Badge>
          </p>
          {m.items.length === 0 ? (
            <div className="mt-3">
              <Empty>Aucune réunion à venir.</Empty>
            </div>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {m.items.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <Link
                    href={`/meetings/${item.id}`}
                    className="font-medium text-ink hover:underline"
                  >
                    {item.title}
                  </Link>
                  <p className="text-xs text-subtle">
                    {MEETING_STATUS_LABELS[item.status]} · {item.participants} directeurs ·{" "}
                    {dateTime(item.scheduledAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      );
    }
  }
}
