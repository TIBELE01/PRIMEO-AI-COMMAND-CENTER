"use client";

import {
  REPORT_PERIODS,
  REPORT_SOURCE_LABELS,
  REPORT_TYPE_LABELS,
  REPORT_TYPES,
  type ReportDetail,
  type ReportList,
  type ReportQuery,
  type ReportScheduleWrite,
  type ReportSchedules,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Select,
  StatCard,
  Tabs,
  TextField,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime } from "./common";

type Done = ActionResult<{ ok: true }>;
export interface ReportActions {
  list: (query: Partial<ReportQuery>) => Promise<ActionResult<ReportList>>;
  get: (id: string) => Promise<ActionResult<ReportDetail>>;
  setRead: (id: string, read: boolean) => Promise<Done>;
  setStatus: (id: string, status: "published" | "archived") => Promise<Done>;
  listSchedules: () => Promise<ActionResult<ReportSchedules>>;
  createSchedule: (body: ReportScheduleWrite) => Promise<Done>;
  setScheduleEnabled: (id: string, enabled: boolean) => Promise<Done>;
  deleteSchedule: (id: string) => Promise<Done>;
  runScheduleNow: (id: string) => Promise<Done>;
}

const PERIOD_LABELS = { daily: "Quotidien", weekly: "Hebdomadaire", monthly: "Mensuel" } as const;
const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

interface Filters {
  type: string;
  status: "published" | "archived" | "all";
  unread: boolean;
  from: string;
  to: string;
  q: string;
  departmentId: string;
  authorAgentId: string;
}
const EMPTY: Filters = {
  type: "",
  status: "published",
  unread: false,
  from: "",
  to: "",
  q: "",
  departmentId: "",
  authorAgentId: "",
};

const toParams = (f: Filters) => {
  const params: Record<string, string> = { status: f.status };
  if (f.type) params.types = f.type;
  if (f.unread) params.unread = "true";
  if (f.from) params.from = f.from;
  if (f.to) params.to = f.to;
  if (f.q.trim()) params.q = f.q.trim();
  if (f.departmentId) params.departmentId = f.departmentId;
  if (f.authorAgentId) params.authorAgentId = f.authorAgentId;
  return params;
};

export function ReportsCenter({
  initial,
  schedules,
  departments,
  canManage,
  actions,
}: {
  initial: ReportList;
  schedules: ReportSchedules | null;
  departments: Array<{ id: string; name: string }>;
  canManage: boolean;
  actions: ReportActions;
}) {
  const items = [
    {
      id: "reports",
      label: "Rapports",
      count: initial.unread,
      content: (
        <ReportsList
          initial={initial}
          departments={departments}
          canManage={canManage}
          actions={actions}
        />
      ),
    },
    ...(schedules
      ? [
          {
            id: "schedules",
            label: "Rapports automatiques",
            content: <SchedulesPanel initial={schedules} canManage={canManage} actions={actions} />,
          },
        ]
      : []),
  ];
  return <Tabs label="Centre de rapports" items={items} />;
}

function ReportsList({
  initial,
  departments,
  canManage,
  actions,
}: {
  initial: ReportList;
  departments: Array<{ id: string; name: string }>;
  canManage: boolean;
  actions: ReportActions;
}) {
  const [list, setList] = useState(initial);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = (next: Filters) =>
    startTransition(async () => {
      const result = await actions.list({
        ...toParams(next),
        ...(next.type ? { types: [next.type as never] } : {}),
        limit: 50,
      } as Partial<ReportQuery>);
      if (result.ok) {
        setList(result.data);
        setError(null);
      } else setError(result.message);
    });
  const set = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    load(next);
  };
  const exportHref = (format: string) =>
    `/api/export/reports?${new URLSearchParams({ ...toParams(filters), format })}`;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Rapports" value={list.total} />
        <StatCard label="Non lus" value={list.unread} />
        <StatCard label="Hebdomadaires" value={list.byType.weekly ?? 0} />
        <StatCard label="Mensuels" value={list.byType.monthly ?? 0} />
      </div>

      <Card>
        <CardBody>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label="Type"
              value={filters.type}
              onChange={(e) => set({ type: e.target.value })}
            >
              <option value="">Tous</option>
              {REPORT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {REPORT_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
            <Select
              label="Direction"
              value={filters.departmentId}
              onChange={(e) => set({ departmentId: e.target.value })}
            >
              <option value="">Toutes</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Select
              label="Statut"
              value={filters.status}
              onChange={(e) => set({ status: e.target.value as Filters["status"] })}
            >
              <option value="published">Publiés</option>
              <option value="archived">Archivés</option>
              <option value="all">Tous</option>
            </Select>
            <Select
              label="Lecture"
              value={filters.unread ? "unread" : "all"}
              onChange={(e) => set({ unread: e.target.value === "unread" })}
            >
              <option value="all">Tous</option>
              <option value="unread">Non lus</option>
            </Select>
            <TextField
              label="Du"
              type="date"
              value={filters.from}
              onChange={(e) => set({ from: e.target.value })}
            />
            <TextField
              label="Au"
              type="date"
              value={filters.to}
              onChange={(e) => set({ to: e.target.value })}
            />
            <form
              className="sm:col-span-2"
              onSubmit={(e) => {
                e.preventDefault();
                load(filters);
              }}
            >
              <TextField
                label="Recherche"
                value={filters.q}
                onChange={(e) => setFilters({ ...filters, q: e.target.value })}
                placeholder="Titre ou contenu…"
              />
            </form>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-subtle">Exporter la sélection :</span>
            {(["md", "csv", "json"] as const).map((format) => (
              <a
                key={format}
                href={exportHref(format)}
                className="rounded-md border border-line-strong px-3 py-1.5 text-ink hover:bg-surface-muted"
              >
                {format === "md" ? "Markdown" : format.toUpperCase()}
              </a>
            ))}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setFilters(EMPTY);
                load(EMPTY);
              }}
            >
              Réinitialiser
            </Button>
          </div>
        </CardBody>
      </Card>

      {error ? (
        <Alert tone="danger" title="Actualisation impossible">
          {error}
        </Alert>
      ) : null}

      {list.items.length === 0 ? (
        <EmptyState
          icon="reports"
          title="Aucun rapport"
          description="Aucun rapport ne correspond aux filtres. Les directeurs publient ici leurs rapports, à la demande ou selon leur planification."
        />
      ) : (
        <ul className="flex flex-col gap-3" aria-busy={pending}>
          {list.items.map((report) => (
            <li key={report.id}>
              <Card>
                <CardBody>
                  <button
                    type="button"
                    className="flex w-full flex-col gap-1 text-left"
                    aria-expanded={openId === report.id}
                    onClick={() => setOpenId(openId === report.id ? null : report.id)}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      {!report.readAt ? (
                        <Badge tone="brand" dot>
                          Nouveau
                        </Badge>
                      ) : null}
                      <Badge tone="neutral">{REPORT_TYPE_LABELS[report.type]}</Badge>
                      <Badge tone="neutral">{REPORT_SOURCE_LABELS[report.source]}</Badge>
                      {report.status === "archived" ? <Badge tone="warning">Archivé</Badge> : null}
                    </span>
                    <span className="text-base font-semibold text-ink">{report.title}</span>
                    <span className="text-xs text-subtle">
                      {report.author ? `${report.author.name} · ` : ""}
                      {report.department ? `${report.department.name} · ` : ""}
                      {dateTime(report.publishedAt ?? report.createdAt)}
                      {report.mission ? ` · mission ${report.mission.reference}` : ""}
                    </span>
                    {report.summary ? (
                      <span className="text-sm text-muted">{report.summary}</span>
                    ) : null}
                  </button>
                  {openId === report.id ? (
                    <ReportReader
                      id={report.id}
                      canManage={canManage}
                      archived={report.status === "archived"}
                      read={Boolean(report.readAt)}
                      actions={actions}
                      onChanged={() => load(filters)}
                    />
                  ) : null}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportReader({
  id,
  canManage,
  archived,
  read,
  actions,
  onChanged,
}: {
  id: string;
  canManage: boolean;
  archived: boolean;
  read: boolean;
  actions: ReportActions;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!started) {
    setStarted(true);
    void actions.get(id).then((result) => {
      if (result.ok) {
        setDetail(result.data);
        // Ouvrir un rapport le marque comme lu.
        if (!read && canManage) void actions.setRead(id, true).then(onChanged);
      } else setError(result.message);
    });
  }
  const act = (task: () => Promise<Done>) =>
    startTransition(async () => {
      const result = await task();
      if (result.ok) onChanged();
      else setError(result.message);
    });
  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}
      {detail ? (
        <>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div>
              <dt className="inline text-subtle">Auteur : </dt>
              <dd className="inline">
                {detail.author
                  ? `${detail.author.name}${detail.author.title ? ` (${detail.author.title})` : ""}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="inline text-subtle">Publié le : </dt>
              <dd className="inline">{dateTime(detail.publishedAt)}</dd>
            </div>
            <div>
              <dt className="inline text-subtle">Origine : </dt>
              <dd className="inline">{REPORT_SOURCE_LABELS[detail.source]}</dd>
            </div>
            <div>
              <dt className="inline text-subtle">Mission source : </dt>
              <dd className="inline">
                {detail.mission ? (
                  <Link className="underline" href={`/missions/${detail.mission.reference}`}>
                    {detail.mission.reference} — {detail.mission.title}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            {detail.periodStart ? (
              <div className="sm:col-span-2">
                <dt className="inline text-subtle">Période : </dt>
                <dd className="inline">
                  {dateTime(detail.periodStart)} → {dateTime(detail.periodEnd)}
                </dd>
              </div>
            ) : null}
          </dl>
          <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-md bg-surface-muted p-4 font-sans text-sm leading-relaxed text-ink">
            {detail.content}
          </pre>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() => act(() => actions.setRead(id, false))}
              >
                Marquer non lu
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={pending}
                onClick={() =>
                  act(() => actions.setStatus(id, archived ? "published" : "archived"))
                }
              >
                {archived ? "Désarchiver" : "Archiver"}
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted">Chargement…</p>
      )}
    </div>
  );
}

function SchedulesPanel({
  initial,
  canManage,
  actions,
}: {
  initial: ReportSchedules;
  canManage: boolean;
  actions: ReportActions;
}) {
  const { toast } = useToast();
  const [data, setData] = useState(initial);
  const [agentId, setAgentId] = useState(initial.items[0]?.agentId ?? "");
  const [period, setPeriod] = useState<(typeof REPORT_PERIODS)[number]>("weekly");
  const [weekday, setWeekday] = useState(1);
  const [monthDay, setMonthDay] = useState(1);
  const [runTime, setRunTime] = useState("08:00");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const reload = async () => {
    const result = await actions.listSchedules();
    if (result.ok) setData(result.data);
  };
  const run = (task: () => Promise<Done>, success: string) =>
    startTransition(async () => {
      setError(null);
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        await reload();
      } else setError(result.message);
    });

  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title="Rapports périodiques des directeurs">
        Chaque directeur rédige son rapport à l&apos;heure choisie, à partir de son activité réelle
        (missions, livrables, validations, alertes, indicateurs), selon le format défini dans ses
        instructions. Le rapport arrive ici, dans le centre de rapports.
      </Alert>
      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      {canManage ? (
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-ink">Planifier un rapport</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Select
                label="Directeur"
                value={agentId}
                onChange={(e) => setAgentId(e.target.value)}
              >
                {data.items.map((d) => (
                  <option key={d.agentId} value={d.agentId}>
                    {d.name} — {d.department}
                  </option>
                ))}
              </Select>
              <Select
                label="Périodicité"
                value={period}
                onChange={(e) => setPeriod(e.target.value as typeof period)}
              >
                {REPORT_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {PERIOD_LABELS[p]}
                  </option>
                ))}
              </Select>
              {period === "weekly" ? (
                <Select
                  label="Jour"
                  value={String(weekday)}
                  onChange={(e) => setWeekday(Number(e.target.value))}
                >
                  {WEEKDAYS.map((label, i) => (
                    <option key={label} value={i + 1}>
                      {label}
                    </option>
                  ))}
                </Select>
              ) : null}
              {period === "monthly" ? (
                <TextField
                  label="Jour du mois (1–28)"
                  type="number"
                  min={1}
                  max={28}
                  value={monthDay}
                  onChange={(e) => setMonthDay(Number(e.target.value))}
                />
              ) : null}
              <TextField
                label="Heure (Paris)"
                type="time"
                value={runTime}
                onChange={(e) => setRunTime(e.target.value)}
              />
            </div>
            <div className="mt-3">
              <Button
                disabled={pending || !agentId}
                onClick={() =>
                  run(
                    () =>
                      actions.createSchedule({
                        agentId,
                        period,
                        runTime,
                        timezone: "Europe/Paris",
                        ...(period === "weekly" ? { weekday } : {}),
                        ...(period === "monthly" ? { monthDay } : {}),
                      }),
                    "Rapport planifié",
                  )
                }
              >
                Planifier
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      <ul className="flex flex-col gap-3">
        {data.items
          .filter((d) => d.schedules.length > 0 || d.lastReport)
          .map((director) => (
            <li key={director.agentId}>
              <Card>
                <CardBody>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-base font-semibold text-ink">{director.name}</p>
                      <p className="text-xs text-subtle">
                        {director.title ? `${director.title} · ` : ""}
                        {director.department}
                      </p>
                    </div>
                    {!director.hasReportInstructions ? (
                      <Badge tone="warning">Pas de consignes de rapport : format par défaut</Badge>
                    ) : null}
                  </div>
                  {director.lastReport ? (
                    <p className="mt-2 text-sm text-muted">
                      Dernier rapport : {director.lastReport.title} (
                      {dateTime(director.lastReport.publishedAt)})
                    </p>
                  ) : null}
                  <ul className="mt-3 flex flex-col divide-y divide-line">
                    {director.schedules.map((s) => (
                      <li
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                      >
                        <span className="flex flex-col">
                          <span className="font-medium text-ink">
                            {PERIOD_LABELS[s.period]}
                            {s.period === "weekly" && s.weekday
                              ? ` · ${WEEKDAYS[s.weekday - 1]}`
                              : ""}
                            {s.period === "monthly" && s.monthDay ? ` · le ${s.monthDay}` : ""} ·{" "}
                            {s.runTime}
                          </span>
                          <span className="text-xs text-subtle">
                            {s.isEnabled ? `Prochain : ${dateTime(s.nextRunAt)}` : "En pause"}
                            {s.lastRunAt
                              ? ` · dernier : ${dateTime(s.lastRunAt)} (${s.lastJobStatus ?? s.lastStatus ?? "?"})`
                              : ""}
                            {s.consecutiveFailures > 0
                              ? ` · ${s.consecutiveFailures} échec(s) de suite`
                              : ""}
                          </span>
                          {s.lastJobError ? (
                            <span className="text-xs text-danger">{s.lastJobError}</span>
                          ) : null}
                        </span>
                        {canManage ? (
                          <span className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={pending}
                              onClick={() =>
                                run(
                                  () => actions.runScheduleNow(s.id),
                                  "Rapport en cours de rédaction",
                                )
                              }
                            >
                              Lancer maintenant
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() =>
                                run(
                                  () => actions.setScheduleEnabled(s.id, !s.isEnabled),
                                  s.isEnabled ? "Mis en pause" : "Réactivé",
                                )
                              }
                            >
                              {s.isEnabled ? "Suspendre" : "Réactiver"}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() =>
                                run(() => actions.deleteSchedule(s.id), "Planification supprimée")
                              }
                            >
                              Supprimer
                            </Button>
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            </li>
          ))}
      </ul>
    </div>
  );
}
