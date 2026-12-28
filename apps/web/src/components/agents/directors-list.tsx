"use client";

import {
  AGENT_KIND_LABELS,
  AGENT_STATUS_LABELS,
  AUTONOMY_LABELS,
  type AgentKind,
  type AgentStatus,
  type AgentSummary,
  type BootstrapReport,
  type Department,
} from "@primeo/shared";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  buttonClasses,
  Card,
  cx,
  EmptyState,
  Icon,
  Select,
  StatCard,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useId, useMemo, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";
import { formatUsd, STATUS_TONE } from "./labels";

export interface DirectorsListActions {
  setStatus: (id: string, status: "active" | "paused") => Promise<ActionResult<unknown>>;
  /** Crée le directeur de chaque direction qui n'en a pas (amorçage des 7 directions). */
  bootstrap?: () => Promise<ActionResult<BootstrapReport>>;
}

type StatusFilter = "visible" | AgentStatus;
type KindFilter = AgentKind | "all";
type Sort = "name" | "activity" | "cost" | "missions";

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "visible", label: "Tous (hors retirés)" },
  { value: "active", label: AGENT_STATUS_LABELS.active },
  { value: "paused", label: AGENT_STATUS_LABELS.paused },
  { value: "draft", label: AGENT_STATUS_LABELS.draft },
  { value: "retired", label: AGENT_STATUS_LABELS.retired },
];

/** Palette d'identité des directions : chaque direction garde une couleur stable. */
const DIRECTION_COLORS = [
  "#0055FF",
  "#FF6600",
  "#7C3AED",
  "#0D9488",
  "#D9468F",
  "#0EA5E9",
  "#B7791F",
  "#2F855A",
];

function directionColor(name: string | null | undefined): string {
  if (!name) return "#94A3B8";
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return DIRECTION_COLORS[hash % DIRECTION_COLORS.length] ?? DIRECTION_COLORS[0]!;
}

/** Normalise pour une recherche tolérante aux accents et à la casse. */
const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function filterAgents(
  agents: AgentSummary[],
  filters: { query: string; status: StatusFilter; kind: KindFilter; departmentId: string },
): AgentSummary[] {
  const needle = fold(filters.query.trim());
  return agents.filter((agent) => {
    if (filters.kind !== "all" && agent.kind !== filters.kind) return false;
    if (filters.departmentId && agent.departmentId !== filters.departmentId) return false;
    if (filters.status === "visible" ? agent.status === "retired" : agent.status !== filters.status)
      return false;
    if (!needle) return true;
    return fold(
      [agent.displayName, agent.title, agent.departmentName ?? "", agent.slug].join(" "),
    ).includes(needle);
  });
}

export function sortAgents(agents: AgentSummary[], sort: Sort): AgentSummary[] {
  const copy = [...agents];
  const byName = (a: AgentSummary, b: AgentSummary) =>
    a.displayName.localeCompare(b.displayName, "fr");
  switch (sort) {
    case "activity":
      return copy.sort(
        (a, b) =>
          (b.indicators.lastActivityAt ?? "").localeCompare(a.indicators.lastActivityAt ?? "") ||
          byName(a, b),
      );
    case "cost":
      return copy.sort(
        (a, b) => b.indicators.costMonthUsd - a.indicators.costMonthUsd || byName(a, b),
      );
    case "missions":
      return copy.sort(
        (a, b) => b.indicators.activeMissions - a.indicators.activeMissions || byName(a, b),
      );
    default:
      return copy.sort((a, b) => byName(a, b));
  }
}

export function DirectorsList({
  initialAgents,
  departments,
  canManage,
  actions,
  onBootstrapped,
}: {
  initialAgents: AgentSummary[];
  departments: Department[];
  canManage: boolean;
  actions: DirectorsListActions;
  /** Rechargement des données serveur après l'amorçage. */
  onBootstrapped?: () => void;
}) {
  const { toast } = useToast();
  const searchId = useId();
  const filtersPanelId = useId();
  const [agents, setAgents] = useState(initialAgents);
  // Les données serveur rechargées (après un amorçage) remplacent l'état local.
  const [seenAgents, setSeenAgents] = useState(initialAgents);
  if (seenAgents !== initialAgents) {
    setSeenAgents(initialAgents);
    setAgents(initialAgents);
  }
  const [bootstrapping, setBootstrapping] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("visible");
  const [kind, setKind] = useState<KindFilter>("director");
  const [departmentId, setDepartmentId] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const visible = useMemo(
    () => sortAgents(filterAgents(agents, { query, status, kind, departmentId }), sort),
    [agents, query, status, kind, departmentId, sort],
  );
  const totals = useMemo(() => {
    const live = agents.filter((agent) => agent.status === "active");
    return {
      active: live.length,
      missions: live.reduce((sum, agent) => sum + agent.indicators.activeMissions, 0),
      done: agents.reduce((sum, agent) => sum + agent.indicators.completed30d, 0),
      cost: agents.reduce((sum, agent) => sum + agent.indicators.costMonthUsd, 0),
    };
  }, [agents]);
  const filtered =
    query !== "" || status !== "visible" || kind !== "director" || departmentId !== "";
  const secondaryCount = [
    status !== "visible" ? status : "",
    departmentId,
    sort !== "name" ? sort : "",
  ].filter(Boolean).length;

  function bootstrap() {
    if (!actions.bootstrap) return;
    setBootstrapping(true);
    startTransition(async () => {
      const result = await actions.bootstrap!();
      setBootstrapping(false);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError(null);
      const { created, skipped, failed } = result.data;
      const detail =
        failed.length > 0
          ? `${failed.length} échec(s) : ${failed.map((f) => f.reason).join(" ")}`
          : skipped.length > 0
            ? `${skipped.length} direction(s) avaient déjà un directeur.`
            : undefined;
      toast({
        title: `${created.length} directeur${created.length > 1 ? "s" : ""} créé${created.length > 1 ? "s" : ""}`,
        ...(detail ? { description: detail } : {}),
        tone: failed.length > 0 ? "warning" : "success",
      });
      onBootstrapped?.();
    });
  }

  function changeStatus(agent: AgentSummary, next: "active" | "paused") {
    setBusyId(agent.id);
    startTransition(async () => {
      const result = await actions.setStatus(agent.id, next);
      setBusyId(null);
      if (result.ok) {
        setError(null);
        setAgents((current) =>
          current.map((item) => (item.id === agent.id ? { ...item, status: next } : item)),
        );
        toast({
          title:
            next === "active"
              ? `${agent.displayName} est actif`
              : `${agent.displayName} est en pause`,
          tone: "success",
        });
      } else {
        setError(result.message);
      }
    });
  }

  function reset() {
    setQuery("");
    setStatus("visible");
    setKind("director");
    setDepartmentId("");
    setSort("name");
  }

  /** Affiche tous les agents d'une direction (directeurs et sous-agents). */
  function showDirectionAgents(target: string) {
    setDepartmentId(target);
    setKind("all");
    setFiltersOpen(true);
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3">
        <StatCard label="Agents actifs" value={totals.active} icon={<Icon name="directors" />} />
        <StatCard
          label="Missions en cours"
          value={totals.missions}
          icon={<Icon name="missions" />}
          tone="accent"
        />
        <StatCard
          label="Terminées (30 j)"
          value={totals.done}
          icon={<Icon name="check" />}
          tone="success"
        />
        <StatCard
          label="Coût IA du mois"
          value={formatUsd(totals.cost)}
          icon={<Icon name="performance" />}
          tone="neutral"
        />
      </div>

      <div className="flex flex-col gap-3 rounded-[1.75rem] border border-line/35 bg-surface p-3 shadow-card sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <label htmlFor={searchId} className="sr-only">
              Rechercher
            </label>
            <Icon
              name="search"
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-brand/70"
            />
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher un nom, une fonction…"
              autoComplete="off"
              className="h-11 w-full rounded-xl border border-line/70 bg-surface-muted/60 pr-3 pl-10 text-base text-ink shadow-xs transition placeholder:text-subtle hover:border-brand/30 focus:border-brand focus:bg-surface focus:ring-4 focus:ring-brand/15 focus:outline-none sm:text-sm"
            />
          </div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls={filtersPanelId}
            onClick={() => setFiltersOpen((value) => !value)}
            className={cx(
              "inline-flex h-11 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold transition duration-200",
              secondaryCount > 0
                ? "bg-gradient-to-r from-[#0055ff] to-[#2f7bff] text-white shadow-brand"
                : "border border-line/80 bg-surface text-ink shadow-xs hover:border-brand/30 hover:bg-brand-soft/60",
            )}
          >
            <Icon name="settings" className="h-4 w-4" />
            Filtres
            {secondaryCount > 0 ? (
              <span className="tabular inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/25 px-1.5 text-[11px] font-bold text-white">
                {secondaryCount}
              </span>
            ) : null}
            <Icon
              name={filtersOpen ? "chevron-up" : "chevron-down"}
              className={cx("h-4 w-4", secondaryCount > 0 ? "opacity-80" : "text-subtle")}
            />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Type d'agent"
            className="flex gap-1 rounded-2xl bg-surface-muted p-1"
          >
            {(["director", "specialist", "all"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => setKind(option)}
                className={cx(
                  "min-h-9 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition duration-200",
                  kind === option
                    ? "bg-gradient-to-r from-[#0055ff] to-[#2f7bff] text-white shadow-brand"
                    : "text-muted hover:bg-surface hover:text-ink hover:shadow-xs",
                )}
              >
                {option === "all" ? "Tous" : option === "director" ? "Directeurs" : "Sous-agents"}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted" aria-live="polite">
            {visible.length} résultat{visible.length > 1 ? "s" : ""}
            {filtered ? (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={reset}
                  className="font-semibold text-brand-ink underline"
                >
                  Réinitialiser
                </button>
              </>
            ) : null}
          </p>
        </div>

        <div
          id={filtersPanelId}
          className={cx(
            filtersOpen
              ? "grid grid-cols-1 gap-3 border-t border-line/70 pt-3 sm:grid-cols-3"
              : "hidden",
          )}
        >
          <Select
            label="Statut"
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusFilter)}
          >
            {STATUS_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Select
            label="Direction"
            value={departmentId}
            onChange={(event) => setDepartmentId(event.target.value)}
          >
            <option value="">Toutes</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
          <Select
            label="Trier par"
            value={sort}
            onChange={(event) => setSort(event.target.value as Sort)}
          >
            <option value="name">Nom</option>
            <option value="activity">Dernière activité</option>
            <option value="missions">Missions en cours</option>
            <option value="cost">Coût du mois</option>
          </Select>
        </div>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}

      {visible.length === 0 ? (
        <Card>
          {agents.length === 0 ? (
            <EmptyState
              icon="directors"
              tone="brand"
              title="Aucun directeur pour l'instant"
              description="Initialisez d'un coup les 7 directions de Primeo avec leurs directeurs IA (personnalité, instructions, objectifs et outils par défaut), ou créez un directeur sur mesure."
              actions={
                canManage ? (
                  <>
                    {actions.bootstrap ? (
                      <Button variant="primary" loading={bootstrapping} onClick={bootstrap}>
                        Initialiser les 7 directions
                      </Button>
                    ) : null}
                    <Link
                      href="/directors/new"
                      className={buttonClasses({
                        variant: actions.bootstrap ? "secondary" : "primary",
                      })}
                    >
                      Créer un directeur
                    </Link>
                  </>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              icon="search"
              title="Aucun résultat"
              description="Aucun agent ne correspond à ces critères."
              actions={
                <Button variant="secondary" onClick={reset}>
                  Réinitialiser les filtres
                </Button>
              }
            />
          )}
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((agent) => (
            <li key={agent.id} className="h-full">
              <AgentCard
                agent={agent}
                canManage={canManage}
                busy={busyId === agent.id}
                directionCount={
                  agent.departmentId
                    ? agents.filter(
                        (item) =>
                          item.departmentId === agent.departmentId && item.status !== "retired",
                      ).length
                    : 0
                }
                onStatus={(next) => changeStatus(agent, next)}
                onShowAgents={
                  agent.departmentId ? () => showDirectionAgents(agent.departmentId!) : undefined
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AgentCard({
  agent,
  canManage,
  busy,
  directionCount,
  onStatus,
  onShowAgents,
}: {
  agent: AgentSummary;
  canManage: boolean;
  busy: boolean;
  directionCount: number;
  onStatus: (status: "active" | "paused") => void;
  onShowAgents?: (() => void) | undefined;
}) {
  const { indicators } = agent;
  const [open, setOpen] = useState(false);
  const accent = directionColor(agent.departmentName);
  const stats: { label: string; value: string }[] = [
    { label: "En cours", value: String(indicators.activeMissions) },
    { label: "Terminées 30 j", value: String(indicators.completed30d) },
    { label: "Échecs 30 j", value: String(indicators.failed30d) },
    { label: "Coût du mois", value: formatUsd(indicators.costMonthUsd) },
  ];
  return (
    <Card interactive className="h-full overflow-hidden">
      <article
        aria-label={agent.displayName}
        className="relative flex h-full flex-col gap-3 p-4 sm:p-5"
      >
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-1.5"
          style={{ background: `linear-gradient(90deg, ${accent}, ${accent}55)` }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-[0.06]"
          style={{ background: `linear-gradient(180deg, ${accent}, transparent)` }}
        />
        <header className="relative flex items-start gap-3">
          <span
            className="relative shrink-0 rounded-full"
            style={{ boxShadow: `0 0 0 2px var(--pm-surface), 0 0 0 4px ${accent}55` }}
          >
            <Avatar name={agent.displayName} size="md" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[15px] leading-snug font-bold tracking-tight text-ink">
              <Link href={`/directors/${agent.id}`} className="hover:underline">
                {agent.displayName}
              </Link>
            </h3>
            <p className="truncate text-xs text-muted">{agent.title}</p>
          </div>
          <Badge tone={STATUS_TONE[agent.status]} dot>
            {AGENT_STATUS_LABELS[agent.status]}
          </Badge>
        </header>

        <div className="relative flex flex-wrap items-center gap-1.5">
          <Badge tone={agent.kind === "director" ? "violet" : "brand"}>
            {AGENT_KIND_LABELS[agent.kind]}
          </Badge>
          {indicators.activeMissions > 0 ? (
            <Badge tone="warning">{indicators.activeMissions} en cours</Badge>
          ) : null}
          {agent.departmentName ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
              <span
                aria-hidden
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: accent }}
              />
              <span className="truncate">{agent.departmentName}</span>
            </span>
          ) : null}
        </div>

        {open ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-line/35 bg-surface-muted/70 p-3.5">
            <dl className="grid grid-cols-2 gap-3">
              {stats.map((stat) => (
                <div key={stat.label}>
                  <dt className="text-[11px] text-muted">{stat.label}</dt>
                  <dd className="tabular text-base font-semibold text-ink">{stat.value}</dd>
                </div>
              ))}
            </dl>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
              <span>Autonomie : {AUTONOMY_LABELS[agent.autonomyLevel].label}</span>
              <span>{indicators.objectivesActive} objectif(s) actif(s)</span>
              <span>
                {indicators.lastActivityAt ? (
                  <>
                    Actif{" "}
                    <time dateTime={indicators.lastActivityAt} suppressHydrationWarning>
                      {formatRelativeTime(indicators.lastActivityAt)}
                    </time>
                  </>
                ) : (
                  "Aucune activité"
                )}
              </span>
            </p>
          </div>
        ) : null}

        <footer className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line/35 pt-3">
          <Link
            href={`/directors/${agent.id}`}
            className={buttonClasses({ variant: "secondary", size: "sm" })}
          >
            <Icon name="chevron-right" className="h-4 w-4" />
            Ouvrir la fiche
          </Link>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Masquer les détails" : "Détails"}
          </Button>
          {onShowAgents ? (
            <Button size="sm" variant="ghost" onClick={onShowAgents}>
              <Icon name="team" className="h-4 w-4" />
              Agents de la direction{" "}
              {directionCount > 0 ? (
                <span className="tabular text-subtle">({directionCount})</span>
              ) : null}
            </Button>
          ) : null}
          {canManage && agent.status === "active" ? (
            <Button size="sm" variant="ghost" loading={busy} onClick={() => onStatus("paused")}>
              Mettre en pause
            </Button>
          ) : null}
          {canManage && (agent.status === "paused" || agent.status === "draft") ? (
            <Button size="sm" variant="ghost" loading={busy} onClick={() => onStatus("active")}>
              {agent.status === "draft" ? "Activer" : "Reprendre"}
            </Button>
          ) : null}
        </footer>
      </article>
    </Card>
  );
}
