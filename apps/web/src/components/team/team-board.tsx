"use client";

import {
  OPENCODE_ROLE_LABELS,
  type OpenCodeAgent,
  type OpenCodeOverview,
  type OpenCodePermissionRequest,
  type OpenCodeThread,
  type OpenCodeThreadDetail,
  type TeamRequest,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  buttonClasses,
  cx,
  Icon,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import type { ChatActions } from "./chat-panel";
import { ChatPanel } from "./chat-panel";
import { PermissionRequestsPanel } from "./permission-requests-panel";
import { StartChat } from "./start-chat";
import {
  agentAvailability,
  agentDirection,
  asRecord,
  frDateTime,
  frTime,
  readConnectorRuntime,
  readString,
  TeamOverview,
  type ConnectorRuntime,
} from "./team-overview";
import { ValidationsPanel } from "./validations-panel";

export interface TeamBoardInitial {
  overview: OpenCodeOverview;
  agents: OpenCodeAgent[];
  threads: OpenCodeThread[];
  permissions: OpenCodePermissionRequest[];
  requests: TeamRequest[];
}

export interface TeamBoardActions {
  refresh: () => Promise<ActionResult<TeamBoardInitial>>;
  threadDetail: (threadId: string) => Promise<ActionResult<OpenCodeThreadDetail>>;
  startThread: (agentId: string) => Promise<ActionResult<OpenCodeThreadDetail>>;
  sendMessage: ChatActions["send"];
  interruptThread: ChatActions["interrupt"];
  decidePermission: ChatActions["decidePermission"];
  decideRequest: NonNullable<ChatActions["decideRequest"]>;
  refreshPermissions: () => Promise<ActionResult<{ items: OpenCodePermissionRequest[] }>>;
  refreshRequests: () => Promise<ActionResult<{ items: TeamRequest[] }>>;
  syncNow: () => Promise<ActionResult<{ ok: true }>>;
  createConnector: (
    name: string,
  ) => Promise<ActionResult<{ id: string; name: string; token: string }>>;
}

type WorkspaceTab = "conversations" | "directory" | "validations";
type RoleFilter = "all" | OpenCodeAgent["role"];

function initials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s/_-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "IA";
  const first = parts[0] ?? "IA";
  const second = parts[1];
  return (second ? `${first[0] ?? ""}${second[0] ?? ""}` : first.slice(0, 2)).toUpperCase();
}

function AgentAvatar({ agent, size = "md" }: { agent: OpenCodeAgent; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={cx(
        "flex shrink-0 items-center justify-center rounded-xl font-bold text-white shadow-xs",
        size === "sm" ? "h-8 w-8 text-[10px]" : "h-10 w-10 text-xs",
      )}
      style={{ backgroundColor: agent.color || "var(--pm-brand)" }}
    >
      {initials(agent.displayName)}
    </span>
  );
}

function ConnectionBanner({
  connector,
  canManage,
  busy,
  onSync,
  onOpenPairing,
}: {
  connector: ConnectorRuntime;
  canManage: boolean;
  busy: boolean;
  onSync: () => void;
  onOpenPairing: () => void;
}) {
  const blocked = connector.blockedForms ?? 0;
  if (connector.status === "online" && blocked === 0) return null;
  const tone =
    connector.status === "online" ? "warning" : connector.status === "unknown" ? "info" : "warning";
  const title =
    connector.status === "quota"
      ? `Quota gratuit atteint jusqu'à ${connector.quotaTime}`
      : connector.status === "offline"
        ? "Primeo Link hors ligne"
        : connector.status === "unknown"
          ? "Primeo Link non appairé ou état inconnu"
          : "Formulaires bloqués auto-annulés";

  return (
    <Alert tone={tone} title={title}>
      <div className="flex flex-col gap-2 text-xs">
        <p className="[overflow-wrap:anywhere]">
          {connector.label}
          {connector.host ? ` · hôte : ${connector.host}` : ""}
          {connector.activeSessions.length > 0
            ? ` · sessions actives : ${connector.activeSessions.join(", ")}`
            : ""}
          {blocked > 0
            ? ` · ${blocked} formulaire${blocked > 1 ? "s" : ""} bloqué${blocked > 1 ? "s" : ""} auto-annulé${blocked > 1 ? "s" : ""}`
            : ""}
          .
          {connector.status === "offline" || connector.status === "quota"
            ? " Les messages envoyés restent en file d'attente jusqu'à la reconnexion ou la fin du quota."
            : connector.status === "unknown"
              ? " Appairez Primeo Link pour recevoir les réponses des agents."
              : " Les formulaires bloqués ont été annulés automatiquement par le connecteur."}
        </p>
        <div className="flex flex-wrap gap-2">
          {canManage ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={onSync}>
              Synchroniser maintenant
            </Button>
          ) : null}
          {!connector.present ? (
            <Button size="sm" variant="secondary" onClick={onOpenPairing}>
              Appairer le connecteur
            </Button>
          ) : null}
        </div>
      </div>
    </Alert>
  );
}

/** Carte du DG IA : interlocuteur principal, identité Primeo. */
function PrimaryAgentCard({ agent, hasThread }: { agent: OpenCodeAgent; hasThread: boolean }) {
  return (
    <Card className="overflow-hidden border border-brand/20 bg-brand text-on-brand shadow-lg">
      <CardBody className="gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <AgentAvatar agent={agent} size="md" />
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold tracking-tight text-on-brand">
                {agent.displayName}
              </h3>
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-on-brand">
                Interlocuteur principal
              </span>
              {hasThread ? (
                <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold text-on-brand">
                  Conversation ouverte
                </span>
              ) : null}
            </div>
            <p className="line-clamp-2 max-w-xl text-xs leading-relaxed text-white/90">
              {agent.description ?? "Coordinateur des directions IA."}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-white/80">
              <code className="rounded-lg bg-white/15 px-1.5 py-0.5">{agent.opencodeId}</code>
              {agent.modelName ? (
                <span className="rounded-lg bg-white/15 px-1.5 py-0.5">{agent.modelName}</span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto">
          <Link
            href={`/team/${agent.id}`}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-surface px-5 text-xs font-bold tracking-wide text-brand-ink uppercase shadow-md transition hover:bg-surface-muted active:translate-y-px"
          >
            <Icon name="communications" className="h-4 w-4" />
            Messagerie
          </Link>
          <Link
            href="/team/hierarchie/directions"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/35 bg-white/15 px-5 text-xs font-bold tracking-wide text-on-brand uppercase transition hover:bg-white/25"
          >
            <Icon name="team" className="h-4 w-4" />
            Équipe
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}

/** Carte d'une direction : identité réelle et agents rattachés par direction renseignée. */
function DirectionCard({
  agent,
  hasThread,
  members,
  threadAgents,
}: {
  agent: OpenCodeAgent;
  hasThread: boolean;
  members: OpenCodeAgent[];
  threadAgents: Set<string>;
}) {
  const accent = agent.color || "var(--pm-brand)";
  return (
    <Card interactive className="relative h-full overflow-hidden border border-line/70">
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-1.5"
        style={{ background: `linear-gradient(90deg, ${accent}, ${accent}66)` }}
      />
      <article aria-label={agent.displayName} className="relative flex h-full flex-col gap-3.5 p-5">
        <header className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-3">
            <AgentAvatar agent={agent} size="md" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 className="text-[15.5px] leading-snug font-bold tracking-tight text-ink">
                {agent.displayName}
              </h3>
              <code className="truncate text-[11px] text-subtle">{agent.opencodeId}</code>
            </div>
          </div>
          <Badge tone="accent">{OPENCODE_ROLE_LABELS[agent.role]}</Badge>
        </header>

        {agent.description ? (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted">{agent.description}</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5">
          {agentDirection(agent) ? <Badge tone="brand">{agentDirection(agent)}</Badge> : null}
          {agent.modelName ? <Badge tone="neutral">{agent.modelName}</Badge> : null}
          {hasThread ? <Badge tone="success">Conversation ouverte</Badge> : null}
        </div>

        {members.length > 0 ? (
          <details className="group overflow-hidden rounded-2xl border border-line/60 bg-surface-muted/70">
            <summary className="no-marker flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-ink">
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden
                  className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface text-subtle shadow-xs"
                >
                  <Icon name="team" className="h-3.5 w-3.5" />
                </span>
                Agents de la direction
                <span className="tabular rounded-full bg-surface px-2 py-0.5 text-[11px] font-bold text-muted shadow-xs">
                  {members.length}
                </span>
              </span>
              <Icon
                name="chevron-down"
                className="h-4 w-4 text-subtle transition group-open:rotate-180"
              />
            </summary>
            <ul className="flex flex-col gap-1 border-t border-line/60 p-2">
              {members.map((member) => (
                <li key={member.id}>
                  <Link
                    href={`/team/${member.id}`}
                    className="flex min-h-11 items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs transition hover:bg-surface hover:shadow-xs"
                  >
                    <AgentAvatar agent={member} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">
                        {member.displayName}
                      </span>
                      <span className="block truncate text-[11px] text-subtle">
                        {member.description ?? OPENCODE_ROLE_LABELS[member.role]}
                      </span>
                    </span>
                    {threadAgents.has(member.id) ? (
                      <span
                        aria-label="Conversation ouverte"
                        title="Conversation ouverte"
                        className="h-2 w-2 shrink-0 rounded-full bg-success"
                      />
                    ) : null}
                    <Icon name="chevron-right" className="h-3.5 w-3.5 shrink-0 text-subtle" />
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
          <Link
            href={`/team/${agent.id}`}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-brand/30 bg-brand-soft px-2 text-[11px] font-bold tracking-wide text-brand-ink uppercase transition hover:border-brand hover:bg-brand hover:text-on-brand"
          >
            <Icon name="communications" className="h-3.5 w-3.5" />
            Messagerie
          </Link>
          <Link
            href={`/team/hierarchie/directions/${agent.id}`}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-accent/40 bg-accent-soft px-2 text-[11px] font-bold tracking-wide text-accent-ink uppercase transition hover:border-accent hover:bg-accent hover:text-on-brand"
          >
            <Icon name="team" className="h-3.5 w-3.5" />
            Équipe
          </Link>
        </div>
      </article>
    </Card>
  );
}

function OperationalCard({ agent, hasThread }: { agent: OpenCodeAgent; hasThread: boolean }) {
  return (
    <Card interactive className="relative h-full overflow-hidden border border-line/70">
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-1"
        style={{ backgroundColor: agent.color || "var(--pm-brand)" }}
      />
      <article aria-label={agent.displayName} className="flex h-full flex-col gap-3 p-4 sm:p-5">
        <header className="flex items-start gap-2.5">
          <AgentAvatar agent={agent} size="sm" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-bold text-ink">{agent.displayName}</h3>
            <code className="block truncate text-[11px] text-subtle">{agent.opencodeId}</code>
          </div>
        </header>
        {agent.description ? (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted">{agent.description}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center gap-1.5">
          {agentDirection(agent) ? <Badge tone="brand">{agentDirection(agent)}</Badge> : null}
          {hasThread ? <Badge tone="success">Conversation ouverte</Badge> : null}
        </div>
        <Link
          href={`/team/${agent.id}`}
          className={buttonClasses({ size: "sm", variant: "secondary", className: "w-full" })}
        >
          Ouvrir la conversation
        </Link>
      </article>
    </Card>
  );
}

/**
 * Messagerie Fondateur ↔ Agents IA branchée sur les données réelles de Primeo Link :
 * sidebar filtrable par direction, disponibilité objective, bulles et états réels,
 * permissions/validations, annuaire et appairage du connecteur.
 */
export function TeamBoard({
  initial,
  canManage,
  actions,
}: {
  initial: TeamBoardInitial;
  canManage: boolean;
  actions: TeamBoardActions;
}) {
  const { toast } = useToast();
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<WorkspaceTab>("conversations");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [directionFilter, setDirectionFilter] = useState<string>("all");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [query, setQuery] = useState("");
  const [activeAgentId, setActiveAgentId] = useState<string | null>(
    () => initial.agents.find((agent) => agent.role === "dg")?.id ?? initial.agents[0]?.id ?? null,
  );
  const [threadDetail, setThreadDetail] = useState<OpenCodeThreadDetail | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [connectorName, setConnectorName] = useState("termux");
  const [connectorToken, setConnectorToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const connector = useMemo(() => readConnectorRuntime(data.overview), [data.overview]);
  const threadAgents = useMemo(
    () => new Set(data.threads.map((thread) => thread.agentId)),
    [data.threads],
  );
  const threadByAgent = useMemo(
    () => new Map(data.threads.map((thread) => [thread.agentId, thread])),
    [data.threads],
  );
  const pendingByThread = useMemo(() => {
    const map = new Map<string, OpenCodePermissionRequest[]>();
    for (const permission of data.permissions) {
      if (permission.status !== "pending" || !permission.threadId) continue;
      map.set(permission.threadId, [...(map.get(permission.threadId) ?? []), permission]);
    }
    return map;
  }, [data.permissions]);

  const refreshAll = useCallback(async () => {
    const result = await actions.refresh();
    if (result.ok) {
      setData(result.data);
      setError(null);
      setRefreshError(null);
    } else {
      setRefreshError(result.message);
    }
    return result;
  }, [actions.refresh]);

  // Actualisation périodique de l'état réel du connecteur et des disponibilités.
  useEffect(() => {
    let cancelled = false;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void (async () => {
        try {
          const result = await actions.refresh();
          if (cancelled) return;
          if (result.ok) {
            setData(result.data);
            setRefreshError(null);
          } else {
            setRefreshError(result.message);
          }
        } catch (cause) {
          if (!cancelled) {
            setRefreshError(
              `Actualisation de l'équipe impossible : ${cause instanceof Error ? cause.message : String(cause)}`,
            );
          }
        }
      })();
    }, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [actions.refresh]);

  const activeAgent = data.agents.find((agent) => agent.id === activeAgentId) ?? null;
  const activeThread = activeAgent ? (threadByAgent.get(activeAgent.id) ?? null) : null;
  const detailLoader = actions.threadDetail;

  useEffect(() => {
    if (!activeThread) {
      setThreadDetail(null);
      setThreadError(null);
      return;
    }
    let cancelled = false;
    setThreadLoading(true);
    void (async () => {
      try {
        const result = await detailLoader(activeThread.id);
        if (cancelled) return;
        if (result.ok) {
          setThreadDetail(result.data);
          setThreadError(null);
        } else {
          setThreadDetail(null);
          setThreadError(result.message);
        }
      } catch (cause) {
        if (!cancelled) {
          setThreadDetail(null);
          setThreadError(
            `Chargement de la conversation impossible : ${cause instanceof Error ? cause.message : String(cause)}`,
          );
        }
      } finally {
        if (!cancelled) setThreadLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeThread?.id, detailLoader]);

  const chatActions: ChatActions = useMemo(
    () => ({
      refresh: actions.threadDetail,
      send: async (threadId, content) => {
        const result = await actions.sendMessage(threadId, content);
        if (result.ok) void refreshAll();
        return result;
      },
      interrupt: actions.interruptThread,
      decidePermission: async (id, input) => {
        const result = await actions.decidePermission(id, input);
        if (result.ok) void refreshAll();
        return result;
      },
      decideRequest: async (id, input) => {
        const result = await actions.decideRequest(id, input);
        if (result.ok) void refreshAll();
        return result;
      },
    }),
    [
      actions.threadDetail,
      actions.sendMessage,
      actions.interruptThread,
      actions.decidePermission,
      actions.decideRequest,
      refreshAll,
    ],
  );

  const linkedRequests = useMemo(() => {
    if (!activeThread) return [];
    const sessionId = activeThread.opencodeSessionId;
    const messageMissions = new Set(
      (threadDetail?.messages ?? [])
        .flatMap((message) => [
          readString(message.metadata.missionId),
          readString(message.metadata.missionReference),
        ])
        .filter((value): value is string => Boolean(value)),
    );
    return data.requests.filter((request) => {
      const meta = asRecord(request.metadata);
      if (readString(meta.threadId) === activeThread.id) return true;
      if (sessionId && readString(meta.sessionId) === sessionId) return true;
      const mission = readString(meta.mission);
      if (mission && messageMissions.has(mission)) return true;
      return false;
    });
  }, [activeThread, threadDetail?.messages, data.requests]);

  const realDirections = useMemo(
    () =>
      [
        ...new Set(
          data.agents
            .map(agentDirection)
            .filter((direction): direction is string => Boolean(direction)),
        ),
      ].sort((first, second) => first.localeCompare(second, "fr")),
    [data.agents],
  );

  const filteredAgents = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.agents
      .filter((agent) => {
        if (roleFilter !== "all" && agent.role !== roleFilter) return false;
        const direction = agentDirection(agent);
        if (directionFilter !== "all" && direction !== directionFilter) return false;
        if (!needle) return true;
        return [
          agent.displayName,
          agent.name,
          agent.opencodeId,
          agent.description ?? "",
          direction ?? "",
          readString(asRecord(agent.metadata).department) ?? "",
        ]
          .join(" ")
          .toLowerCase()
          .includes(needle);
      })
      .sort((first, second) => first.sortOrder - second.sortOrder);
  }, [data.agents, directionFilter, query, roleFilter]);

  const startChatActions = useMemo(
    () => ({
      ...chatActions,
      start: async (agentId: string) => {
        const result = await actions.startThread(agentId);
        if (result.ok) void refreshAll();
        return result;
      },
    }),
    [chatActions, actions.startThread, refreshAll],
  );

  const refresh = () =>
    startTransition(async () => {
      const result = await actions.refresh();
      if (result.ok) {
        setData(result.data);
        setError(null);
        setRefreshError(null);
      } else {
        setError(result.message);
      }
    });

  const syncNow = () =>
    startTransition(async () => {
      const result = await actions.syncNow();
      if (result.ok) {
        toast({
          title: "Synchronisation demandée",
          description: "Primeo Link la réalisera dans les prochaines secondes s'il est en ligne.",
          tone: "success",
        });
        setError(null);
      } else {
        setError(result.message);
      }
    });

  const createConnector = () =>
    startTransition(async () => {
      const name = connectorName.trim();
      if (!name) {
        setError("Donnez un nom au connecteur (par exemple « termux »).");
        return;
      }
      const result = await actions.createConnector(name);
      if (result.ok) {
        setConnectorToken(result.data.token);
        setCopied(false);
        setError(null);
        toast({
          title: "Jeton généré",
          description: "Copiez-le maintenant : il ne sera plus réaffiché.",
          tone: "success",
        });
      } else {
        setError(result.message);
      }
    });

  const copyToken = async () => {
    if (!connectorToken) return;
    try {
      await navigator.clipboard.writeText(connectorToken);
      setCopied(true);
      toast({ title: "Jeton copié", tone: "success" });
    } catch {
      toast({
        title: "Copie impossible",
        description: "Sélectionnez le jeton et copiez-le manuellement.",
        tone: "danger",
      });
    }
  };

  const { overview, agents, permissions, requests } = data;
  const primaryAgents = agents.filter((agent) => agent.role === "dg");
  const directions = agents.filter((agent) => agent.role === "direction");
  const operational = agents.filter((agent) => agent.role === "operationnel");
  const byDirection = new Map<string, OpenCodeAgent[]>();
  const ungrouped: OpenCodeAgent[] = [];
  for (const agent of operational) {
    const key = agentDirection(agent);
    if (!key) {
      ungrouped.push(agent);
    } else {
      byDirection.set(key, [...(byDirection.get(key) ?? []), agent]);
    }
  }

  const pendingPermissionsCount = permissions.filter((item) => item.status === "pending").length;
  const pendingRequestsCount = requests.filter((item) => item.status === "pending").length;

  const sidebar = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-ink">Agents &amp; fils</h2>
          <p className="text-[11px] text-subtle">
            {filteredAgents.length}/{agents.length} agents · {data.threads.length} conversation
            {data.threads.length > 1 ? "s" : ""} ouverte
            {data.threads.length > 1 ? "s" : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Fermer la liste des agents"
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-surface-muted hover:text-ink lg:hidden"
        >
          <Icon name="close" className="h-4 w-4" />
        </button>
      </div>

      <label className="flex flex-col gap-1">
        <span className="sr-only">Rechercher un agent ou un fil</span>
        <div className="relative">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-subtle"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nom, identifiant, direction…"
            className="h-11 w-full rounded-xl border border-line bg-surface pr-3 pl-9 text-sm text-ink shadow-xs outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
          />
        </div>
      </label>

      <div role="group" aria-label="Filtrer par rôle" className="flex flex-wrap gap-1.5">
        {(
          [
            ["all", "Tous"],
            ["dg", "DG IA"],
            ["direction", "Directions"],
            ["operationnel", "Opérationnels"],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={roleFilter === value ? "primary" : "secondary"}
            aria-pressed={roleFilter === value}
            onClick={() => setRoleFilter(value)}
          >
            {label}
          </Button>
        ))}
      </div>

      <div
        role="group"
        aria-label="Filtrer par direction réelle"
        className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1"
      >
        <Button
          size="sm"
          variant={directionFilter === "all" ? "primary" : "secondary"}
          aria-pressed={directionFilter === "all"}
          onClick={() => setDirectionFilter("all")}
        >
          Toutes directions
        </Button>
        {realDirections.map((direction) => (
          <Button
            key={direction}
            size="sm"
            variant={directionFilter === direction ? "primary" : "secondary"}
            aria-pressed={directionFilter === direction}
            onClick={() => setDirectionFilter(direction)}
          >
            {direction}
          </Button>
        ))}
      </div>

      <ul className="flex flex-col gap-1.5 overflow-y-auto lg:max-h-[65vh]">
        {filteredAgents.map((agent) => {
          const thread = threadByAgent.get(agent.id) ?? null;
          const availabilityLabel = agentAvailability({
            agent,
            connector,
            thread,
            messages: threadDetail && activeAgent?.id === agent.id ? threadDetail.messages : [],
            permissions: pendingByThread.get(thread?.id ?? "") ?? [],
          });
          const selected = agent.id === activeAgentId;
          return (
            <li key={agent.id}>
              <button
                type="button"
                onClick={() => {
                  setActiveAgentId(agent.id);
                  setSidebarOpen(false);
                  setTab("conversations");
                }}
                aria-current={selected ? "true" : undefined}
                className={cx(
                  "flex w-full items-start gap-2.5 rounded-2xl border p-2.5 text-left transition",
                  selected
                    ? "border-brand/40 bg-brand-soft shadow-xs"
                    : "border-line/70 bg-surface hover:border-line-strong hover:shadow-xs",
                )}
              >
                <AgentAvatar agent={agent} size="sm" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[13px] font-bold text-ink">
                      {agent.displayName}
                    </span>
                    {thread ? (
                      <span
                        aria-label="Conversation ouverte"
                        title="Conversation ouverte"
                        className="h-2 w-2 shrink-0 rounded-full bg-brand"
                      />
                    ) : null}
                  </span>
                  <span className="truncate text-[11px] text-muted">
                    {agentDirection(agent) ?? OPENCODE_ROLE_LABELS[agent.role]}
                    {thread?.lastMessageAt ? ` · ${frTime(thread.lastMessageAt)}` : ""}
                  </span>
                  <span className="flex items-center gap-1 text-[10.5px] text-subtle">
                    <span
                      aria-hidden
                      className={cx(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        availabilityLabel.tone === "success"
                          ? "bg-success"
                          : availabilityLabel.tone === "brand"
                            ? "bg-brand"
                            : availabilityLabel.tone === "warning"
                              ? "bg-warning"
                              : availabilityLabel.tone === "danger"
                                ? "bg-danger"
                                : "bg-subtle",
                      )}
                    />
                    <span className="truncate">{availabilityLabel.label}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {filteredAgents.length === 0 ? (
          <li className="rounded-xl border border-line/70 bg-surface-muted/50 p-3 text-xs text-muted">
            Aucun agent ne correspond à ce filtre. Aucune donnée n&apos;est inventée pour compléter
            la liste.
          </li>
        ) : null}
      </ul>

      <div className="rounded-xl border border-line/70 bg-surface-muted/50 p-3 text-[11px] text-subtle">
        Disponibilité calculée uniquement depuis le connecteur, les sessions actives, les messages
        synchronisés et les permissions en attente.
        {connector.quotaTime ? ` Quota gratuit jusqu'à ${connector.quotaTime}.` : ""}
        {connector.host ? ` Hôte : ${connector.host}.` : ""}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Sections de l'équipe IA" className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant={tab === "conversations" ? "primary" : "secondary"}
              aria-pressed={tab === "conversations"}
              onClick={() => setTab("conversations")}
            >
              Messagerie
            </Button>
            <Button
              size="sm"
              variant={tab === "directory" ? "primary" : "secondary"}
              aria-pressed={tab === "directory"}
              onClick={() => setTab("directory")}
            >
              Équipe &amp; appairage
            </Button>
            <Button
              size="sm"
              variant={tab === "validations" ? "primary" : "secondary"}
              aria-pressed={tab === "validations"}
              onClick={() => setTab("validations")}
            >
              Validations
              {pendingRequestsCount + pendingPermissionsCount > 0
                ? ` (${pendingRequestsCount + pendingPermissionsCount})`
                : ""}
            </Button>
          </div>
          <Badge
            tone={
              connector.status === "online"
                ? "success"
                : connector.status === "quota"
                  ? "warning"
                  : connector.status === "offline"
                    ? "danger"
                    : "neutral"
            }
            dot
          >
            {connector.status === "online"
              ? "Primeo Link en ligne"
              : connector.status === "quota"
                ? `Quota jusqu'à ${connector.quotaTime}`
                : connector.status === "offline"
                  ? "Primeo Link hors ligne"
                  : "Connecteur non appairé"}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" loading={pending} onClick={refresh}>
            Actualiser
          </Button>
        </div>
      </div>

      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}
      {refreshError ? (
        <Alert tone="danger" title="Actualisation impossible">
          {refreshError}
        </Alert>
      ) : null}

      {tab === "conversations" ? (
        <>
          <ConnectionBanner
            connector={connector}
            canManage={canManage}
            busy={pending}
            onSync={syncNow}
            onOpenPairing={() => setTab("directory")}
          />
          <div className="flex flex-col gap-3 lg:hidden">
            <Button
              size="sm"
              variant="secondary"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <Icon name="team" className="h-4 w-4" />
              {sidebarOpen ? "Masquer les agents" : `Agents & fils (${agents.length})`}
            </Button>
            <div
              className={cx(
                "max-h-[55vh] flex-col overflow-y-auto rounded-2xl border border-line bg-surface p-3 shadow-xs",
                sidebarOpen ? "flex" : "hidden",
              )}
            >
              {sidebar}
            </div>
          </div>
          <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(270px,330px)_minmax(0,1fr)]">
            <div className="hidden flex-col rounded-2xl border border-line bg-surface p-3 shadow-xs lg:flex">
              {sidebar}
            </div>
            <div className="min-w-0">
              {!activeAgent ? (
                <Card>
                  <p className="p-5 text-sm text-muted">
                    Aucun agent synchronisé. Vérifiez que Primeo Link est en ligne et appairé.
                  </p>
                </Card>
              ) : threadError ? (
                <Alert tone="danger" title="Conversation indisponible">
                  {threadError}
                </Alert>
              ) : activeThread && threadDetail && threadDetail.thread.id === activeThread.id ? (
                <ChatPanel
                  key={threadDetail.thread.id}
                  initial={threadDetail}
                  agent={activeAgent}
                  canManage={canManage}
                  connectorOnline={overview.connector?.online ?? null}
                  actions={chatActions}
                  connector={connector}
                  overview={overview}
                  linkedRequests={linkedRequests}
                  showConnectionBanner={false}
                />
              ) : activeThread ? (
                <Card>
                  <p className="p-5 text-sm text-muted">
                    {threadLoading
                      ? `Chargement de la conversation avec ${activeAgent.displayName}…`
                      : `Conversation en cours de synchronisation pour ${activeAgent.displayName}…`}
                  </p>
                </Card>
              ) : (
                <StartChat
                  agent={activeAgent}
                  canManage={canManage}
                  connectorOnline={overview.connector?.online ?? null}
                  actions={startChatActions}
                />
              )}
            </div>
          </div>
        </>
      ) : null}

      {tab === "directory" ? (
        <div className="flex flex-col gap-5">
          <Card className="border-brand/20 bg-brand-soft/60">
            <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-on-brand"
                >
                  <Icon name="team" className="h-5 w-5" />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[10px] font-bold tracking-[0.14em] text-brand-ink uppercase">
                    Parcours hiérarchique
                  </span>
                  <h2 className="text-[15px] font-bold tracking-tight text-ink">
                    Fondateur → DG IA → 7 directions → agents opérationnels
                  </h2>
                  <p className="text-xs text-muted">
                    Progression par cartes « Messagerie » et « Équipe », fil d&apos;Ariane et
                    données réelles synchronisées.
                  </p>
                </div>
              </div>
              <Link
                href="/team/hierarchie"
                className={buttonClasses({ size: "sm", variant: "primary", className: "shrink-0" })}
              >
                Ouvrir le parcours
                <Icon name="chevron-right" className="h-4 w-4" />
              </Link>
            </CardBody>
          </Card>
          <TeamOverview overview={overview} />
          {canManage ? (
            <Card aria-label="Appairage Primeo Link">
              <details className="group">
                <summary className="no-marker flex min-h-14 cursor-pointer items-center justify-between gap-3 px-5 py-4 sm:px-6">
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
                    >
                      <Icon name="communications" className="h-5 w-5" />
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[10px] font-bold tracking-[0.14em] text-brand-ink uppercase">
                        Primeo Link
                      </span>
                      <span className="text-[15px] font-bold tracking-tight text-ink">
                        Appairer ou réinitialiser le connecteur Termux
                      </span>
                    </span>
                  </span>
                  <Icon
                    name="chevron-down"
                    className="h-4 w-4 shrink-0 text-subtle transition group-open:rotate-180"
                  />
                </summary>
                <CardBody className="border-t border-line/60">
                  <p className="text-[13px] leading-relaxed text-muted">
                    Le jeton n&apos;est affiché qu&apos;une seule fois. Il sert au connecteur local
                    à s&apos;authentifier par HTTPS sortant ; il est stocké haché en base.
                  </p>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
                      <span className="font-medium text-ink">Nom du connecteur</span>
                      <input
                        value={connectorName}
                        onChange={(event) => setConnectorName(event.target.value)}
                        maxLength={80}
                        className="h-11 rounded-xl border border-line/80 bg-surface px-3.5 text-base text-ink shadow-xs outline-none focus:border-brand focus:ring-4 focus:ring-brand/15 sm:text-sm"
                        placeholder="termux"
                      />
                    </label>
                    <Button size="sm" loading={pending} onClick={createConnector}>
                      Générer un jeton
                    </Button>
                  </div>
                  {connectorToken ? (
                    <div className="flex flex-col gap-2">
                      <Alert tone="warning" title="Copiez ce jeton maintenant">
                        Il ne sera plus jamais affiché. Placez-le dans{" "}
                        <code className="font-mono">PRIMEO_CONNECTOR_TOKEN</code> sur Termux (voir{" "}
                        <code className="font-mono">docs/deployment/primeo-link.md</code>).
                      </Alert>
                      <div className="flex flex-wrap items-center gap-2">
                        <code
                          data-testid="connector-token"
                          className="min-w-0 flex-1 [overflow-wrap:anywhere] rounded-xl border border-line/70 bg-surface-muted px-3 py-2 font-mono text-xs text-ink"
                        >
                          {connectorToken}
                        </code>
                        <Button size="sm" variant="secondary" onClick={() => void copyToken()}>
                          {copied ? "Copié" : "Copier"}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardBody>
              </details>
            </Card>
          ) : null}

          <section aria-label="DG IA — interlocuteur principal" className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <span aria-hidden className="h-2 w-2 rounded-full bg-accent" />
              <h2 className="text-sm font-bold tracking-tight text-ink">
                DG IA — interlocuteur principal
              </h2>
            </div>
            <div className="grid gap-4">
              {primaryAgents.map((agent) => (
                <PrimaryAgentCard
                  key={agent.id}
                  agent={agent}
                  hasThread={threadAgents.has(agent.id)}
                />
              ))}
              {primaryAgents.length === 0 ? (
                <p className="text-sm text-subtle">
                  Le DG IA n&apos;est pas encore synchronisé. Vérifiez que Primeo Link est en ligne.
                </p>
              ) : null}
            </div>
          </section>

          <section aria-label="Directions" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span aria-hidden className="h-2 w-2 rounded-full bg-brand" />
                <h2 className="text-sm font-bold tracking-tight text-ink">Directions</h2>
              </div>
              <span className="rounded-full border border-line/60 bg-surface px-3 py-1 text-[11px] font-semibold text-muted shadow-xs">
                {directions.length} directions · {operational.length - ungrouped.length} agents
                rattachés par direction réelle
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {directions.map((agent) => {
                const key = agentDirection(agent);
                return (
                  <DirectionCard
                    key={agent.id}
                    agent={agent}
                    hasThread={threadAgents.has(agent.id)}
                    members={(key ? byDirection.get(key) : undefined) ?? []}
                    threadAgents={threadAgents}
                  />
                );
              })}
            </div>
          </section>

          {ungrouped.length > 0 ? (
            <section aria-label="Autres agents opérationnels" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span aria-hidden className="h-2 w-2 rounded-full bg-violet" />
                  <h2 className="text-sm font-bold tracking-tight text-ink">
                    Agents sans direction renseignée
                  </h2>
                </div>
                <span className="rounded-full border border-line/60 bg-surface px-3 py-1 text-[11px] font-semibold text-muted shadow-xs">
                  {ungrouped.length}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {ungrouped.map((agent) => (
                  <OperationalCard
                    key={agent.id}
                    agent={agent}
                    hasThread={threadAgents.has(agent.id)}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "validations" ? (
        <div className="flex flex-col gap-6">
          <ConnectionBanner
            connector={connector}
            canManage={canManage}
            busy={pending}
            onSync={syncNow}
            onOpenPairing={() => setTab("directory")}
          />
          <section aria-label="Validations de l'équipe IA OpenCode" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-semibold tracking-tight text-ink">
                Équipe IA — validations N1/N2
              </h2>
              <p className="text-[13px] text-muted">
                Demandes <code className="font-mono text-xs">primeo-ai-team</code> · décisions
                tracées dans{" "}
                <code className="font-mono text-xs">workspace/90-partage/decisions/</code> ·
                dernière synchronisation : {frDateTime(overview.generatedAt)}.
              </p>
            </div>
            <ValidationsPanel
              initial={requests}
              canDecide={canManage}
              actions={{ refresh: actions.refreshRequests, decide: actions.decideRequest }}
            />
          </section>

          <section
            aria-label="Permissions d'outils des agents OpenCode"
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-semibold tracking-tight text-ink">
                Équipe IA — permissions d&apos;outils
              </h2>
              <p className="text-[13px] text-muted">
                Outils demandés par les agents · réponses possibles : « Autoriser une fois » ou «
                Refuser » uniquement.
              </p>
            </div>
            <PermissionRequestsPanel
              initial={permissions}
              canDecide={canManage}
              actions={{
                refresh: actions.refreshPermissions,
                decide: actions.decidePermission,
              }}
            />
          </section>
        </div>
      ) : null}
    </div>
  );
}
