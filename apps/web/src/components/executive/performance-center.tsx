"use client";

import {
  KPI_DIRECTION_LABELS,
  KPI_DIRECTIONS,
  KPI_METRIC_LABELS,
  KPI_METRICS,
  KPI_STATUS_LABELS,
  type Kpi,
  type KpiSeries,
  type KpiWrite,
  type PerformanceCompare,
  type PerformanceObjective,
  type PerformanceObjectiveWrite,
  type PerformanceOverview,
  type PerformanceScope,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  ProgressBar,
  Select,
  Tabs,
  Textarea,
  TextField,
  useToast,
} from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateOnly, dateTime, kpiTone, number, Sparkline } from "./common";

type Done = ActionResult<{ ok: true }>;
export interface PerformanceActions {
  refresh: (includeArchived: boolean) => Promise<ActionResult<PerformanceOverview>>;
  compare: (days: number) => Promise<ActionResult<PerformanceCompare>>;
  series: (id: string, days: number) => Promise<ActionResult<KpiSeries>>;
  createObjective: (body: PerformanceObjectiveWrite) => Promise<Done>;
  archiveObjective: (id: string, archived: boolean) => Promise<Done>;
  createKpi: (body: KpiWrite) => Promise<Done>;
  archiveKpi: (id: string, archived: boolean) => Promise<Done>;
  record: (id: string, value: number, note?: string) => Promise<Done>;
  applyDefaults: (agentId: string) => Promise<ActionResult<{ applied: number }>>;
}

const statusBadge = (kpi: Kpi) => (
  <Badge tone={kpiTone(kpi.state.status)} dot>
    {KPI_STATUS_LABELS[kpi.state.status]}
  </Badge>
);

export function PerformanceCenter({
  initial,
  initialCompare,
  canManage,
  actions,
}: {
  initial: PerformanceOverview;
  initialCompare: PerformanceCompare | null;
  canManage: boolean;
  actions: PerformanceActions;
}) {
  const [overview, setOverview] = useState(initial);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = async (archived = showArchived) => {
    const result = await actions.refresh(archived);
    if (result.ok) {
      setOverview(result.data);
      setError(null);
    } else setError(result.message);
  };

  const items = [
    {
      id: "scopes",
      label: "Objectifs et indicateurs",
      content: (
        <div className="flex flex-col gap-4">
          <label className="flex items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => {
                setShowArchived(e.target.checked);
                void reload(e.target.checked);
              }}
            />
            Afficher les éléments archivés
          </label>
          {error ? (
            <Alert tone="danger" title="Actualisation impossible">
              {error}
            </Alert>
          ) : null}
          {overview.scopes.length === 0 ? (
            <EmptyState
              icon="performance"
              title="Aucun périmètre"
              description="Aucun directeur actif."
            />
          ) : (
            overview.scopes.map((scope) => (
              <ScopeCard
                key={`${scope.kind}-${scope.id ?? "company"}`}
                scope={scope}
                canManage={canManage}
                actions={actions}
                onChanged={() => reload()}
              />
            ))
          )}
        </div>
      ),
    },
    {
      id: "compare",
      label: "Comparaison",
      content: <ComparePanel initial={initialCompare} actions={actions} />,
    },
  ];
  return <Tabs label="Performance Center" items={items} />;
}

function ScopeCard({
  scope,
  canManage,
  actions,
  onChanged,
}: {
  scope: PerformanceScope;
  canManage: boolean;
  actions: PerformanceActions;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [creating, setCreating] = useState<"objective" | "kpi" | null>(null);
  const [pending, startTransition] = useTransition();
  const s = scope.summary;
  const ownerKey =
    scope.kind === "agent"
      ? { agentId: scope.id ?? undefined }
      : scope.kind === "department"
        ? { departmentId: scope.id ?? undefined }
        : {};
  const total = s.onTrack + s.atRisk + s.offTrack + s.noData;
  const canOwn = scope.kind !== "company" && scope.id;

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-ink">{scope.name}</h3>
            <p className="text-xs text-subtle">
              {scope.kind === "agent"
                ? `${scope.title ?? "Directeur"}${scope.department ? ` · ${scope.department}` : ""}`
                : scope.kind === "department"
                  ? "Direction"
                  : "Entreprise"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="success">{s.onTrack} dans la cible</Badge>
            {s.atRisk > 0 ? <Badge tone="warning">{s.atRisk} à risque</Badge> : null}
            {s.offTrack > 0 ? <Badge tone="danger">{s.offTrack} hors cible</Badge> : null}
            {s.noData > 0 ? <Badge tone="neutral">{s.noData} sans mesure</Badge> : null}
            {s.score !== null ? <Badge tone="brand">Score {number(s.score, 0)} %</Badge> : null}
          </div>
        </div>
        {total === 0 && scope.objectives.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Aucun objectif ni indicateur défini.</p>
        ) : null}

        <div className="mt-3 flex flex-col gap-4">
          {scope.objectives.map((objective) => (
            <ObjectiveBlock
              key={objective.id}
              objective={objective}
              canManage={canManage}
              actions={actions}
              onChanged={onChanged}
            />
          ))}
          {scope.looseKpis.length > 0 ? (
            <KpiList
              kpis={scope.looseKpis}
              canManage={canManage}
              actions={actions}
              onChanged={onChanged}
            />
          ) : null}
        </div>

        {canManage ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {canOwn ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setCreating(creating === "objective" ? null : "objective")}
                >
                  Nouvel objectif
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setCreating(creating === "kpi" ? null : "kpi")}
                >
                  Nouvel indicateur
                </Button>
              </>
            ) : null}
            {scope.kind === "agent" && scope.id ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await actions.applyDefaults(scope.id as string);
                    if (result.ok) {
                      toast({
                        title:
                          result.data.applied > 0
                            ? `${result.data.applied} indicateur(s) par défaut ajouté(s)`
                            : "Déjà en place",
                        tone: "success",
                      });
                      onChanged();
                    } else toast({ title: result.message, tone: "danger" });
                  })
                }
              >
                Appliquer les indicateurs par défaut
              </Button>
            ) : null}
          </div>
        ) : null}
        {creating === "objective" ? (
          <ObjectiveForm
            owner={ownerKey}
            actions={actions}
            onDone={() => {
              setCreating(null);
              onChanged();
            }}
          />
        ) : null}
        {creating === "kpi" ? (
          <KpiForm
            owner={ownerKey}
            objectives={scope.objectives.filter((o) => !o.archivedAt)}
            actions={actions}
            onDone={() => {
              setCreating(null);
              onChanged();
            }}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}

function ObjectiveBlock({
  objective,
  canManage,
  actions,
  onChanged,
}: {
  objective: PerformanceObjective;
  canManage: boolean;
  actions: PerformanceActions;
  onChanged: () => void;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <div className="rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-ink">
            {objective.title} {objective.archivedAt ? <Badge tone="warning">Archivé</Badge> : null}
          </p>
          {objective.description ? (
            <p className="text-xs text-muted">{objective.description}</p>
          ) : null}
          {objective.periodStart || objective.periodEnd ? (
            <p className="text-xs text-subtle">
              {dateOnly(objective.periodStart)} → {dateOnly(objective.periodEnd)}
            </p>
          ) : null}
        </div>
        {canManage ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                await actions.archiveObjective(objective.id, !objective.archivedAt);
                onChanged();
              })
            }
          >
            {objective.archivedAt ? "Restaurer" : "Archiver"}
          </Button>
        ) : null}
      </div>
      {objective.kpis.length > 0 ? (
        <div className="mt-2">
          <KpiList
            kpis={objective.kpis}
            canManage={canManage}
            actions={actions}
            onChanged={onChanged}
          />
        </div>
      ) : (
        <p className="mt-2 text-xs text-subtle">Aucun indicateur rattaché.</p>
      )}
    </div>
  );
}

function KpiList({
  kpis,
  canManage,
  actions,
  onChanged,
}: {
  kpis: Kpi[];
  canManage: boolean;
  actions: PerformanceActions;
  onChanged: () => void;
}) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {kpis.map((kpi) => (
        <KpiRow
          key={kpi.id}
          kpi={kpi}
          canManage={canManage}
          actions={actions}
          onChanged={onChanged}
        />
      ))}
    </ul>
  );
}

function KpiRow({
  kpi,
  canManage,
  actions,
  onChanged,
}: {
  kpi: Kpi;
  canManage: boolean;
  actions: PerformanceActions;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [series, setSeries] = useState<KpiSeries | null>(null);
  const [days, setDays] = useState(90);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  const loadSeries = (d: number) =>
    startTransition(async () => {
      const result = await actions.series(kpi.id, d);
      if (result.ok) setSeries(result.data);
    });
  const progress = kpi.state.progress;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          className="flex min-w-0 flex-1 flex-col gap-1 text-left"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            if (!open && !series) loadSeries(days);
          }}
        >
          <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
            {kpi.name} {statusBadge(kpi)}{" "}
            {kpi.archivedAt ? <Badge tone="warning">Archivé</Badge> : null}
          </span>
          <span className="text-xs text-subtle">
            {kpi.metric
              ? (KPI_METRIC_LABELS[kpi.metric as keyof typeof KPI_METRIC_LABELS] ?? kpi.metric)
              : "Saisie manuelle"}{" "}
            · {KPI_DIRECTION_LABELS[kpi.direction]}
            {kpi.windowDays ? ` · sur ${kpi.windowDays} j` : ""}
          </span>
        </button>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-lg font-semibold text-ink">
              {kpi.latest ? number(kpi.latest.value) : "—"}{" "}
              <span className="text-xs text-subtle">{kpi.unit}</span>
            </p>
            <p className="text-xs text-subtle">
              Cible : {number(kpi.targetValue)} {kpi.unit}
            </p>
          </div>
          <Sparkline
            values={kpi.series.map((p) => p.value)}
            target={kpi.targetValue}
            width={110}
            height={32}
            label={`Évolution de ${kpi.name}`}
          />
        </div>
      </div>
      {progress !== null ? (
        <div className="mt-2 max-w-xs">
          <ProgressBar
            value={progress}
            label={`Atteinte de la cible : ${kpi.name}`}
            tone={
              kpi.state.status === "on_track"
                ? "success"
                : kpi.state.status === "at_risk"
                  ? "warning"
                  : "danger"
            }
            showValue
          />
        </div>
      ) : null}
      {open ? (
        <div className="mt-3 flex flex-col gap-3 rounded-md bg-surface-muted p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-subtle">Période :</span>
            {[30, 90, 365].map((d) => (
              <Button
                key={d}
                size="sm"
                variant={days === d ? "primary" : "secondary"}
                onClick={() => {
                  setDays(d);
                  loadSeries(d);
                }}
              >
                {d} j
              </Button>
            ))}
          </div>
          {series ? (
            <>
              <Sparkline
                values={series.points.map((p) => p.value)}
                target={series.targetValue}
                width={420}
                height={90}
                label={`Courbe de ${series.name} sur ${days} jours`}
              />
              <p className="text-xs text-subtle">
                {series.points.length} mesure(s)
                {series.points.length > 0
                  ? ` · dernière le ${dateTime(series.points[series.points.length - 1]?.at)}`
                  : ""}
                . Ligne pointillée : cible.
              </p>
            </>
          ) : (
            <p className="text-xs text-muted">{pending ? "Chargement…" : "Pas de courbe."}</p>
          )}
          {canManage && !kpi.archivedAt ? (
            <div className="flex flex-wrap items-end gap-2">
              <TextField
                label={`Nouvelle mesure (${kpi.unit})`}
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <TextField
                label="Note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
              />
              <Button
                size="sm"
                disabled={
                  pending || value.trim() === "" || Number.isNaN(Number(value.replace(",", ".")))
                }
                onClick={() =>
                  startTransition(async () => {
                    const result = await actions.record(
                      kpi.id,
                      Number(value.replace(",", ".")),
                      note.trim() || undefined,
                    );
                    if (result.ok) {
                      toast({ title: "Mesure enregistrée", tone: "success" });
                      setValue("");
                      setNote("");
                      const s = await actions.series(kpi.id, days);
                      if (s.ok) setSeries(s.data);
                      onChanged();
                    } else toast({ title: result.message, tone: "danger" });
                  })
                }
              >
                Enregistrer
              </Button>
            </div>
          ) : null}
          {canManage ? (
            <div>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    await actions.archiveKpi(kpi.id, !kpi.archivedAt);
                    onChanged();
                  })
                }
              >
                {kpi.archivedAt ? "Restaurer l'indicateur" : "Archiver l'indicateur"}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function ObjectiveForm({
  owner,
  actions,
  onDone,
}: {
  owner: { agentId?: string | undefined; departmentId?: string | undefined };
  actions: PerformanceActions;
  onDone: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [periodStart, setPeriodStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [periodEnd, setPeriodEnd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <form
      className="mt-4 flex flex-col gap-3 rounded-md border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const result = await actions.createObjective({
            title,
            status: "active",
            ...(description.trim() ? { description } : {}),
            periodStart,
            periodEnd,
            ...(owner.agentId ? { agentId: owner.agentId } : {}),
            ...(owner.departmentId ? { departmentId: owner.departmentId } : {}),
          });
          if (result.ok) onDone();
          else setError(result.message);
        });
      }}
    >
      <TextField
        label="Objectif"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
        minLength={3}
        maxLength={200}
      />
      <Textarea
        label="Description"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
        maxLength={1000}
      />
      <TextField
        label="Début"
        type="date"
        value={periodStart}
        onChange={(e) => setPeriodStart(e.target.value)}
        required
      />
      <TextField
        label="Échéance"
        type="date"
        value={periodEnd}
        onChange={(e) => setPeriodEnd(e.target.value)}
        required
        min={periodStart}
      />
      {error ? (
        <Alert tone="danger" title="Création impossible">
          {error}
        </Alert>
      ) : null}
      <div>
        <Button
          type="submit"
          disabled={pending || title.trim().length < 3 || !periodStart || !periodEnd}
        >
          Créer l&apos;objectif
        </Button>
      </div>
    </form>
  );
}

function KpiForm({
  owner,
  objectives,
  actions,
  onDone,
}: {
  owner: { agentId?: string | undefined; departmentId?: string | undefined };
  objectives: PerformanceObjective[];
  actions: PerformanceActions;
  onDone: () => void;
}) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [target, setTarget] = useState("");
  const [direction, setDirection] = useState<(typeof KPI_DIRECTIONS)[number]>("higher_is_better");
  const [metric, setMetric] = useState("");
  const [windowDays, setWindowDays] = useState("30");
  const [objectiveId, setObjectiveId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const targetValue = Number(target.replace(",", "."));
  const valid =
    name.trim().length >= 2 &&
    unit.trim() !== "" &&
    target.trim() !== "" &&
    !Number.isNaN(targetValue);
  return (
    <form
      className="mt-4 flex flex-col gap-3 rounded-md border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const result = await actions.createKpi({
            name,
            unit,
            targetValue,
            direction,
            windowDays: Number(windowDays) || 30,
            ...(metric ? { metric: metric as never } : {}),
            ...(objectiveId ? { objectiveId } : {}),
            ...(owner.agentId ? { agentId: owner.agentId } : {}),
            ...(owner.departmentId ? { departmentId: owner.departmentId } : {}),
          });
          if (result.ok) onDone();
          else setError(result.message);
        });
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label="Indicateur"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
        />
        <TextField
          label="Unité (%, $, missions…)"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          required
          maxLength={24}
        />
        <TextField
          label="Valeur cible"
          inputMode="decimal"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          required
        />
        <Select
          label="Sens"
          value={direction}
          onChange={(e) => setDirection(e.target.value as typeof direction)}
        >
          {KPI_DIRECTIONS.map((d) => (
            <option key={d} value={d}>
              {KPI_DIRECTION_LABELS[d]}
            </option>
          ))}
        </Select>
        <Select
          label="Mesure automatique"
          value={metric}
          onChange={(e) => setMetric(e.target.value)}
          hint="Vide = saisie manuelle"
        >
          <option value="">Saisie manuelle</option>
          {KPI_METRICS.map((m) => (
            <option key={m} value={m}>
              {KPI_METRIC_LABELS[m]}
            </option>
          ))}
        </Select>
        <TextField
          label="Fenêtre de calcul (jours)"
          type="number"
          min={1}
          max={365}
          value={windowDays}
          onChange={(e) => setWindowDays(e.target.value)}
        />
        {objectives.length > 0 ? (
          <Select
            label="Objectif rattaché"
            value={objectiveId}
            onChange={(e) => setObjectiveId(e.target.value)}
          >
            <option value="">Aucun</option>
            {objectives.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      {error ? (
        <Alert tone="danger" title="Création impossible">
          {error}
        </Alert>
      ) : null}
      <div>
        <Button type="submit" disabled={pending || !valid}>
          Créer l&apos;indicateur
        </Button>
      </div>
    </form>
  );
}

function ComparePanel({
  initial,
  actions,
}: {
  initial: PerformanceCompare | null;
  actions: PerformanceActions;
}) {
  const [data, setData] = useState(initial);
  const [days, setDays] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const load = (d: number) =>
    startTransition(async () => {
      const result = await actions.compare(d);
      if (result.ok) {
        setData(result.data);
        setError(null);
      } else setError(result.message);
    });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-subtle">Période :</span>
        {[7, 30, 90].map((d) => (
          <Button
            key={d}
            size="sm"
            variant={days === d ? "primary" : "secondary"}
            onClick={() => {
              setDays(d);
              load(d);
            }}
          >
            {d} jours
          </Button>
        ))}
      </div>
      {error ? (
        <Alert tone="danger" title="Comparaison impossible">
          {error}
        </Alert>
      ) : null}
      {data && data.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-md border border-line" aria-busy={pending}>
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="bg-surface-muted text-left text-xs text-subtle">
              <tr>
                <th className="px-3 py-2">Directeur</th>
                {data.metrics.map((m) => (
                  <th key={m} className="px-3 py-2">
                    {KPI_METRIC_LABELS[m as keyof typeof KPI_METRIC_LABELS] ?? m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((row) => (
                <tr key={row.agentId}>
                  <td className="px-3 py-2">
                    <span className="font-medium text-ink">{row.name}</span>
                    <span className="block text-xs text-subtle">{row.department}</span>
                  </td>
                  {data.metrics.map((m) => (
                    <td key={m} className="px-3 py-2 tabular-nums">
                      {number(row.values[m])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          icon="performance"
          title="Rien à comparer"
          description="Aucun directeur actif sur la période."
        />
      )}
    </div>
  );
}
