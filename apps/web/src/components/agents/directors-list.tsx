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
  EmptyState,
  Icon,
  Select,
  StatCard,
  TextField,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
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
      return copy.sort(byName);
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
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Agents actifs" value={totals.active} />
        <StatCard label="Missions en cours" value={totals.missions} />
        <StatCard label="Missions terminées (30 j)" value={totals.done} />
        <StatCard label="Coût IA du mois" value={formatUsd(totals.cost)} />
      </div>

      <Card>
        <div role="search" className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="sm:col-span-2 lg:col-span-2">
            <TextField
              label="Rechercher"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nom, fonction, direction…"
              autoComplete="off"
            />
          </div>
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
          <div role="group" aria-label="Type d'agent" className="flex gap-1.5">
            {(["director", "specialist", "all"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => setKind(option)}
                className={
                  "rounded-full px-3 py-1 text-sm font-medium transition " +
                  (kind === option
                    ? "bg-brand text-on-brand"
                    : "bg-surface-muted text-muted hover:text-ink")
                }
              >
                {option === "all" ? "Tous" : option === "director" ? "Directeurs" : "Sous-agents"}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted" aria-live="polite">
            {visible.length} résultat{visible.length > 1 ? "s" : ""}
            {filtered ? (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={reset}
                  className="font-medium text-brand-ink underline"
                >
                  Réinitialiser
                </button>
              </>
            ) : null}
          </p>
        </div>
      </Card>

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
        <ul className="grid grid-cols-1 gap-6 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((agent) => (
            <li key={agent.id} className="h-full">
              <AgentCard
                agent={agent}
                canManage={canManage}
                busy={busyId === agent.id}
                onStatus={(next) => changeStatus(agent, next)}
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
  onStatus,
}: {
  agent: AgentSummary;
  canManage: boolean;
  busy: boolean;
  onStatus: (status: "active" | "paused") => void;
}) {
  const { indicators } = agent;
  const [open, setOpen] = useState(false);
  const stats: { label: string; value: string }[] = [
    { label: "En cours", value: String(indicators.activeMissions) },
    { label: "Terminées 30 j", value: String(indicators.completed30d) },
    { label: "Échecs 30 j", value: String(indicators.failed30d) },
    { label: "Coût du mois", value: formatUsd(indicators.costMonthUsd) },
  ];
  return (
    <Card interactive className="h-full">
      <article aria-label={agent.displayName} className="flex h-full flex-col gap-5 p-6">
        <header className="flex items-start gap-4">
          <Avatar name={agent.displayName} size="lg" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-lg font-semibold tracking-tight text-ink">
              <Link href={`/directors/${agent.id}`} className="hover:underline">
                {agent.displayName}
              </Link>
            </h3>
            <p className="truncate text-sm text-muted">{agent.title}</p>
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={agent.kind === "director" ? "violet" : "brand"}>
            {AGENT_KIND_LABELS[agent.kind]}
          </Badge>
          <Badge tone={STATUS_TONE[agent.status]} dot>
            {AGENT_STATUS_LABELS[agent.status]}
          </Badge>
          {indicators.activeMissions > 0 ? (
            <Badge tone="warning">{indicators.activeMissions} en cours</Badge>
          ) : null}
          <span className="truncate text-xs text-subtle">{agent.departmentName ?? "—"}</span>
        </div>

        {open ? (
          <div className="flex flex-col gap-4 rounded-lg bg-surface-muted p-4">
            <dl className="grid grid-cols-2 gap-4">
              {stats.map((stat) => (
                <div key={stat.label}>
                  <dt className="text-xs text-muted">{stat.label}</dt>
                  <dd className="tabular text-lg font-semibold text-ink">{stat.value}</dd>
                </div>
              ))}
            </dl>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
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

        <footer className="mt-auto flex flex-wrap items-center gap-2">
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
