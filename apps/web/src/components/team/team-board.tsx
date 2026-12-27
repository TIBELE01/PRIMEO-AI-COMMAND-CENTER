"use client";

import {
  OPENCODE_ROLE_LABELS,
  type OpenCodeAgent,
  type OpenCodeOverview,
  type OpenCodeThread,
} from "@primeo/shared";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  buttonClasses,
  Icon,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { TeamOverview } from "./team-overview";

export interface TeamBoardInitial {
  overview: OpenCodeOverview;
  agents: OpenCodeAgent[];
  threads: OpenCodeThread[];
}

export interface TeamBoardActions {
  refresh: () => Promise<ActionResult<TeamBoardInitial>>;
  syncNow: () => Promise<ActionResult<{ ok: true }>>;
  createConnector: (
    name: string,
  ) => Promise<ActionResult<{ id: string; name: string; token: string }>>;
}

/** Rattachement indicatif des agents opérationnels aux directions (présentation uniquement). */
const DIRECTION_RULES: Array<[string, RegExp]> = [
  [
    "service-client",
    /service client|réclamation|reclamation|support|satisfaction|client[eè]le|client/i,
  ],
  ["rh", /ressources humaines|\brh\b|recrutement|collaborateur|emploi|fiche de poste/i],
  ["daf", /financ|comptab|budget|tr[eé]sor|co[uû]t|administratif/i],
  [
    "cto",
    /techni|d[eé]velopp|ing[eé]nieur|infrastructure|syst[eè]me|test|s[eé]curit[eé]|github|supabase|render/i,
  ],
  ["marketing", /marketing|publicit|communaut|march[eé]|concurrence|contenu|m[eé]dia|r[eé]seaux/i],
  ["commercial", /commercial|vente|prospection|prospect|pipeline/i],
  ["strategie", /strat[eé]g|partenariat|croissance|immobilier/i],
];

function directionKey(agent: OpenCodeAgent): string | null {
  const raw = (agent.direction ?? agent.opencodeId.split("/").pop() ?? agent.name).toLowerCase();
  return raw || null;
}

function matchDirection(agent: OpenCodeAgent, available: Set<string>): string | null {
  const text = `${agent.opencodeId} ${agent.name} ${agent.description ?? ""}`;
  for (const [key, pattern] of DIRECTION_RULES) {
    if (available.has(key) && pattern.test(text)) return key;
  }
  return null;
}

function directionAccent(agent: OpenCodeAgent): string {
  if (agent.color) return agent.color;
  const palette = ["#0055FF", "#FF6600", "#7C3AED", "#0D9488", "#D9468F", "#0EA5E9", "#B7791F"];
  const key = directionKey(agent) ?? agent.displayName;
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return palette[hash % palette.length] ?? palette[0]!;
}

/** Carte du DG IA : héros bleu nuit / bleu Primeo, interlocuteur principal. */
function PrimaryAgentCard({ agent, hasThread }: { agent: OpenCodeAgent; hasThread: boolean }) {
  const href = `/team/${agent.id}`;
  return (
    <Card
      interactive
      className="relative overflow-hidden border-0 bg-gradient-to-br from-night-950 via-night-900 to-[#0d3a9e] text-white shadow-[0_28px_60px_-28px_rgb(11_27_58/0.8)]"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -top-16 -right-10 h-52 w-52 rounded-full bg-[#2f7bff]/50 blur-3xl"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-20 left-1/3 h-44 w-44 rounded-full bg-accent/30 blur-3xl"
      />
      <CardBody className="relative gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex min-w-0 items-start gap-3.5">
          <span
            aria-hidden
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/15 text-base font-bold text-white shadow-lg backdrop-blur"
          >
            DG
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold tracking-tight text-white">{agent.displayName}</h3>
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-white ring-1 ring-white/20 ring-inset">
                Interlocuteur principal
              </span>
              {hasThread ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-success/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200 ring-1 ring-emerald-300/30 ring-inset">
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
                  Conversation ouverte
                </span>
              ) : null}
            </div>
            <p className="line-clamp-2 max-w-xl text-xs leading-relaxed text-blue-100/80">
              {agent.description ?? "Coordinateur des 7 directions IA."}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-blue-100/70">
              <code className="rounded-lg bg-white/10 px-1.5 py-0.5">{agent.opencodeId}</code>
              {agent.modelName ? (
                <span className="rounded-lg bg-white/10 px-1.5 py-0.5">{agent.modelName}</span>
              ) : null}
            </div>
          </div>
        </div>
        <Link
          href={href}
          className="inline-flex h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-night-900 shadow-lg transition hover:bg-brand-soft active:translate-y-px sm:w-auto"
        >
          Dialoguer avec le DG IA
          <Icon name="chevron-right" className="h-4 w-4" />
        </Link>
      </CardBody>
    </Card>
  );
}

/** Carte d'une direction : identité visuelle, accès direct et agents rattachés en accordéon. */
function DirectionCard({
  agent,
  hasThread,
  agents,
  threadAgents,
}: {
  agent: OpenCodeAgent;
  hasThread: boolean;
  agents: OpenCodeAgent[];
  threadAgents: Set<string>;
}) {
  const href = `/team/${agent.id}`;
  const accent = directionAccent(agent);
  return (
    <Card interactive className="relative h-full overflow-hidden">
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-1.5"
        style={{ background: `linear-gradient(90deg, ${accent}, ${accent}66)` }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-28 opacity-[0.07]"
        style={{ background: `linear-gradient(180deg, ${accent}, transparent)` }}
      />
      <article aria-label={agent.displayName} className="relative flex h-full flex-col gap-3.5 p-5">
        <header className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-3">
            <span className="relative shrink-0">
              <Avatar name={agent.displayName} size="lg" className="text-sm font-bold shadow-sm" />
              <span
                aria-hidden
                className="absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full ring-2 ring-surface"
                style={{ backgroundColor: accent }}
              />
            </span>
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
          {agent.modelName ? <Badge tone="neutral">{agent.modelName}</Badge> : null}
          {hasThread ? <Badge tone="success">Conversation ouverte</Badge> : null}
        </div>

        {agents.length > 0 ? (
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
                  {agents.length}
                </span>
              </span>
              <Icon
                name="chevron-down"
                className="h-4 w-4 text-subtle transition group-open:rotate-180"
              />
            </summary>
            <ul className="flex flex-col gap-1 border-t border-line/60 p-2">
              {agents.map((member) => (
                <li key={member.id}>
                  <Link
                    href={`/team/${member.id}`}
                    className="flex min-h-11 items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs transition hover:bg-surface hover:shadow-xs"
                  >
                    <Avatar name={member.displayName} size="sm" className="h-7 w-7 text-[10px]" />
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

        <div className="mt-auto pt-1">
          <Link
            href={href}
            className={buttonClasses({
              size: "sm",
              variant: "secondary",
              className: "w-full hover:border-brand/40 hover:bg-brand-soft/60 hover:text-brand-ink",
            })}
          >
            Ouvrir la conversation
            <Icon name="chevron-right" className="h-4 w-4" />
          </Link>
        </div>
      </article>
    </Card>
  );
}

function OperationalCard({ agent, hasThread }: { agent: OpenCodeAgent; hasThread: boolean }) {
  const accent = agent.color ?? "#94A3B8";
  return (
    <Card interactive className="relative h-full overflow-hidden">
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-1"
        style={{ backgroundColor: accent }}
      />
      <article aria-label={agent.displayName} className="flex h-full flex-col gap-3 p-4 sm:p-5">
        <header className="flex items-start gap-2.5">
          <Avatar name={agent.displayName} size="md" className="text-xs" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-bold text-ink">{agent.displayName}</h3>
            <code className="block truncate text-[11px] text-subtle">{agent.opencodeId}</code>
          </div>
        </header>
        {agent.description ? (
          <p className="line-clamp-2 text-xs leading-relaxed text-muted">{agent.description}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral">{OPENCODE_ROLE_LABELS[agent.role]}</Badge>
          {hasThread ? <Badge tone="success">Conversation ouverte</Badge> : null}
        </div>
        <Link
          href={`/team/${agent.id}`}
          className={buttonClasses({
            size: "sm",
            variant: "secondary",
            className: "w-full hover:border-brand/40 hover:bg-brand-soft/60 hover:text-brand-ink",
          })}
        >
          Ouvrir la conversation
        </Link>
      </article>
    </Card>
  );
}

/**
 * Équipe IA : les 24 agents OpenCode (DG IA, 7 directions, 16 opérationnels) et l'état de
 * Primeo Link. Le DG IA est mis en avant ; chaque direction regroupe ses agents en accordéon.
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
  const [pending, startTransition] = useTransition();
  const [connectorName, setConnectorName] = useState("termux");
  const [connectorToken, setConnectorToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = () =>
    startTransition(async () => {
      const result = await actions.refresh();
      if (result.ok) {
        setData(result.data);
        setError(null);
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

  const { overview, agents, threads } = data;
  const threadAgents = new Set(threads.map((thread) => thread.agentId));
  const primaryAgents = agents.filter((agent) => agent.role === "dg");
  const directions = agents.filter((agent) => agent.role === "direction");
  const operational = agents.filter((agent) => agent.role === "operationnel");
  const directionKeys = new Set(
    directions.map(directionKey).filter((key): key is string => key !== null),
  );
  const byDirection = new Map<string, OpenCodeAgent[]>();
  const ungrouped: OpenCodeAgent[] = [];
  for (const agent of operational) {
    const key = matchDirection(agent, directionKeys);
    if (!key) {
      ungrouped.push(agent);
    } else {
      byDirection.set(key, [...(byDirection.get(key) ?? []), agent]);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-subtle">
          {agents.length} agent{agents.length > 1 ? "s" : ""} synchronisé
          {agents.length > 1 ? "s" : ""} · DG IA, {directions.length} directions,{" "}
          {operational.length} agents opérationnels.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" loading={pending} onClick={refresh}>
            Actualiser
          </Button>
          {canManage ? (
            <Button size="sm" variant="secondary" disabled={pending} onClick={syncNow}>
              Synchroniser maintenant
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      <TeamOverview overview={overview} />

      {canManage ? (
        <Card aria-label="Appairage Primeo Link">
          <details className="group">
            <summary className="no-marker flex min-h-14 cursor-pointer items-center justify-between gap-3 px-5 py-4 sm:px-6">
              <span className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#0055ff] to-[#4f8cff] text-white shadow-brand"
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
                Le jeton n&apos;est affiché qu&apos;une seule fois. Il sert au connecteur local à
                s&apos;authentifier par HTTPS sortant ; il est stocké haché en base.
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
            <PrimaryAgentCard key={agent.id} agent={agent} hasThread={threadAgents.has(agent.id)} />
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
            rattachés
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {directions.map((agent) => {
            const key = directionKey(agent);
            return (
              <DirectionCard
                key={agent.id}
                agent={agent}
                hasThread={threadAgents.has(agent.id)}
                agents={(key ? byDirection.get(key) : undefined) ?? []}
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
                Autres agents opérationnels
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
  );
}
