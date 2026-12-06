"use client";

import {
  AGENT_HEALTH_LABELS,
  type AgentHealth,
  type AgentRuntime,
  type ConsistencyReport,
} from "@primeo/shared";
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState } from "@primeo/ui";
import Link from "next/link";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";
import type { StatusTone } from "./format";
import { useLive } from "./use-live";

const HEALTH_TONE: Record<AgentHealth, StatusTone> = {
  idle: "neutral",
  working: "accent",
  stalled: "warning",
  failing: "danger",
};

interface Overview {
  items: AgentRuntime[];
  engineAlive: boolean;
}

/** Surveillance des agents : santé, battement, dernier résultat, échecs ; contrôle de cohérence. */
export function AgentRuntimeBoard({
  initial,
  consistency,
  refresh,
}: {
  initial: Overview;
  consistency: ConsistencyReport | null;
  refresh: () => Promise<ActionResult<Overview>>;
}) {
  const { data, stale } = useLive(initial, refresh, 5000);
  return (
    <div className="flex flex-col gap-6">
      {!data.engineAlive ? (
        <Alert tone="warning" title="Aucun moteur de traitement actif">
          Aucun battement récent : les agents ne peuvent pas travailler en arrière-plan pour
          l&apos;instant.
        </Alert>
      ) : null}
      {stale ? <Alert tone="info">Actualisation momentanément indisponible.</Alert> : null}
      <Card>
        <CardHeader
          title="Agents"
          description="Mise à jour automatique toutes les 5 secondes. « Ne répond plus » : un traitement n'a plus battu depuis plus longtemps que sa tolérance ; il sera repris."
        />
        {data.items.length === 0 ? (
          <EmptyState
            icon="activity"
            title="Aucun agent actif"
            description="Les directeurs actifs apparaîtront ici."
          />
        ) : (
          <ul className="divide-y divide-line">
            {data.items.map((agent) => (
              <li
                key={agent.agentId}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm"
              >
                <Badge tone={HEALTH_TONE[agent.health]} dot>
                  {AGENT_HEALTH_LABELS[agent.health]}
                </Badge>
                <Link href={`/directors/${agent.agentId}`} className="font-medium underline">
                  {agent.name}
                </Link>
                <span className="text-muted">{agent.title}</span>
                <span className="ml-auto flex flex-wrap gap-x-4 text-xs text-muted">
                  <span>{agent.running} en cours</span>
                  <span>{agent.queued} en file</span>
                  <span>{agent.succeeded24h} réussi(s) / 24 h</span>
                  <span>{agent.failed24h} échec(s) / 24 h</span>
                  <span>
                    {agent.lastHeartbeatAt
                      ? `battement ${formatRelativeTime(agent.lastHeartbeatAt)}`
                      : "aucun battement"}
                  </span>
                </span>
                {agent.lastError ? (
                  <p className="w-full text-xs text-danger">Dernière erreur : {agent.lastError}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader
          title="Contrôle de cohérence"
          description="Anomalies détectées dans les données au moment de l'ouverture de la page."
        />
        <CardBody>
          {consistency === null ? (
            <p className="text-sm text-muted">Contrôle indisponible.</p>
          ) : consistency.count === 0 ? (
            <p className="text-sm">Aucune anomalie.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {consistency.findings.map((finding) => (
                <li key={`${finding.code}-${finding.entityId}`} className="flex items-start gap-2">
                  <Badge
                    tone={
                      finding.severity === "critical"
                        ? "danger"
                        : finding.severity === "warning"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    {finding.severity}
                  </Badge>
                  <span>{finding.message}</span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
