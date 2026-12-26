"use client";

import {
  OPENCODE_ROLE_LABELS,
  type OpenCodeAgent,
  type OpenCodeOverview,
  type OpenCodeThread,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  buttonClasses,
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

function AgentCard({
  agent,
  hasThread,
  primary = false,
}: {
  agent: OpenCodeAgent;
  hasThread: boolean;
  primary?: boolean;
}) {
  const href = `/team/${agent.id}`;
  return (
    <Card
      interactive
      aria-label={`Agent ${agent.displayName}`}
      className={primary ? "border-brand/40 bg-brand-soft/30" : undefined}
    >
      <CardBody className="gap-3 p-5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-3">
            <span
              aria-hidden
              className="mt-1 h-3 w-3 shrink-0 rounded-full ring-2 ring-surface"
              style={{ backgroundColor: agent.color ?? "#1f6feb" }}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <h3 className="text-sm font-semibold leading-snug text-ink">{agent.displayName}</h3>
              <code className="truncate text-[11px] text-subtle">{agent.opencodeId}</code>
            </div>
          </div>
          {primary ? <Badge tone="brand">Interlocuteur principal</Badge> : null}
        </div>
        {agent.description ? (
          <p className="line-clamp-3 text-xs leading-relaxed text-muted">{agent.description}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            tone={agent.role === "dg" ? "brand" : agent.role === "direction" ? "accent" : "neutral"}
          >
            {OPENCODE_ROLE_LABELS[agent.role]}
            {agent.direction ? ` · ${agent.direction}` : ""}
          </Badge>
          {agent.modelName ? <Badge tone="neutral">{agent.modelName}</Badge> : null}
          {hasThread ? <Badge tone="success">Conversation ouverte</Badge> : null}
        </div>
        <div className="pt-1">
          <Link
            href={href}
            className={buttonClasses({
              size: "sm",
              variant: primary ? "primary" : "secondary",
              className: "w-full sm:w-auto",
            })}
          >
            {primary ? "Dialoguer avec le DG IA" : "Ouvrir la conversation"}
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}

/**
 * Équipe IA : les 24 agents OpenCode (DG IA, 7 directions, 16 opérationnels) et l'état de
 * Primeo Link. Chaque agent ouvre une conversation directe avec le fondateur.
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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-subtle">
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
          <CardHeader
            eyebrow="Primeo Link"
            title="Appairer ou réinitialiser le connecteur Termux"
            description="Le jeton n'est affiché qu'une seule fois. Il sert au connecteur local à s'authentifier par HTTPS sortant ; il est stocké haché en base."
          />
          <CardBody>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm">
                <span className="font-medium text-ink">Nom du connecteur</span>
                <input
                  value={connectorName}
                  onChange={(event) => setConnectorName(event.target.value)}
                  maxLength={80}
                  className="h-10 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink shadow-xs outline-none focus:border-brand focus:ring-2 focus:ring-brand/25"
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
                    className="min-w-0 flex-1 break-all rounded-md border border-line-strong bg-surface-muted px-3 py-2 font-mono text-xs text-ink"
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
        </Card>
      ) : null}

      <section aria-label="DG IA — interlocuteur principal" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-ink">DG IA — interlocuteur principal</h2>
        <div className="grid gap-4">
          {primaryAgents.map((agent) => (
            <AgentCard
              key={agent.id}
              agent={agent}
              hasThread={threadAgents.has(agent.id)}
              primary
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
        <h2 className="text-lg font-semibold text-ink">
          Directions <span className="font-normal text-subtle">({directions.length})</span>
        </h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {directions.map((agent) => (
            <AgentCard key={agent.id} agent={agent} hasThread={threadAgents.has(agent.id)} />
          ))}
        </div>
      </section>

      <section aria-label="Agents opérationnels" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-ink">
          Agents opérationnels{" "}
          <span className="font-normal text-subtle">({operational.length})</span>
        </h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {operational.map((agent) => (
            <AgentCard key={agent.id} agent={agent} hasThread={threadAgents.has(agent.id)} />
          ))}
        </div>
      </section>
    </div>
  );
}
