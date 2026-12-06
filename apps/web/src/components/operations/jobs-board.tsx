"use client";

import {
  JOB_KINDS,
  JOB_KIND_LABELS,
  JOB_STATUSES,
  JOB_STATUS_LABELS,
  type JobKind,
  type JobList,
  type JobListQuery,
  type JobStatus,
  type OrchestrationRequest,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Select,
  StatCard,
  Textarea,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";
import { formatDuration, JOB_STATUS_TONE } from "./format";
import { useLive } from "./use-live";

export interface JobsActions {
  refresh: (query: Partial<JobListQuery>) => Promise<ActionResult<JobList>>;
  submit: (input: OrchestrationRequest) => Promise<ActionResult<{ id: string }>>;
}

/** File de traitement en direct : statut de chaque traitement, compteurs, moteur actif, demande au moteur. */
export function JobsBoard({
  initial,
  agents,
  canManage,
  actions,
}: {
  initial: JobList;
  agents: { id: string; name: string }[];
  canManage: boolean;
  actions: JobsActions;
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState<JobStatus | "">("");
  const [kind, setKind] = useState<JobKind | "">("");
  const [message, setMessage] = useState("");
  const [agentId, setAgentId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const query: Partial<JobListQuery> = {
    limit: 50,
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
  };
  const { data, stale, refresh } = useLive(
    initial,
    () => actions.refresh(query),
    3000,
    `${status}|${kind}`,
  );

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const result = await actions.submit({
        type: "message",
        message,
        ...(agentId ? { agentId } : {}),
      });
      if (result.ok) {
        toast({
          title: "Demande mise en file",
          description: "Elle s'exécute en arrière-plan.",
          tone: "success",
        });
        setMessage("");
        refresh();
      } else setError(result.message);
    });
  };

  const { counts } = data;
  return (
    <div className="flex flex-col gap-6">
      {!data.engineAlive ? (
        <Alert tone="warning" title="Aucun moteur de traitement actif">
          Les traitements restent en file tant que le moteur n&apos;a pas démarré (il se réveille en
          quelques secondes après une mise en veille du serveur).
        </Alert>
      ) : null}
      {stale ? (
        <Alert tone="info">
          Actualisation momentanément indisponible : les données affichées peuvent dater de quelques
          secondes.
        </Alert>
      ) : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="En file" value={counts.queued} />
        <StatCard label="En cours" value={counts.running} />
        <StatCard label="Terminés (24 h)" value={counts.succeeded} />
        <StatCard label="En échec (24 h)" value={counts.failed} />
        <StatCard label="Annulés (24 h)" value={counts.cancelled} />
      </div>

      {canManage ? (
        <Card>
          <CardHeader
            title="Confier une demande au moteur"
            description="Le moteur choisit le directeur le plus pertinent (ou celui que vous désignez), lui donne le contexte et les outils autorisés, et journalise chaque étape."
          />
          <CardBody>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Textarea
              label="Demande"
              value={message}
              rows={3}
              maxLength={8000}
              placeholder="Ex. Fais le point sur les missions en retard et propose un plan de rattrapage."
              onChange={(event) => setMessage(event.target.value)}
            />
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <Select
                  label="Directeur"
                  value={agentId}
                  onChange={(event) => setAgentId(event.target.value)}
                >
                  <option value="">Choix automatique</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button loading={pending} disabled={message.trim().length === 0} onClick={submit}>
                Lancer en arrière-plan
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="Traitements"
          description="Mise à jour automatique toutes les 3 secondes."
          actions={
            <div className="flex flex-wrap gap-2">
              <Select
                label="Statut"
                value={status}
                onChange={(event) => setStatus(event.target.value as JobStatus | "")}
              >
                <option value="">Tous</option>
                {JOB_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {JOB_STATUS_LABELS[value]}
                  </option>
                ))}
              </Select>
              <Select
                label="Type"
                value={kind}
                onChange={(event) => setKind(event.target.value as JobKind | "")}
              >
                <option value="">Tous</option>
                {JOB_KINDS.map((value) => (
                  <option key={value} value={value}>
                    {JOB_KIND_LABELS[value]}
                  </option>
                ))}
              </Select>
            </div>
          }
        />
        {data.items.length === 0 ? (
          <EmptyState
            icon="clock"
            title="Aucun traitement"
            description="Les demandes au moteur, les rapports planifiés et les contrôles apparaîtront ici."
          />
        ) : (
          <ul className="divide-y divide-line">
            {data.items.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/operations/${job.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-muted"
                >
                  <Badge tone={JOB_STATUS_TONE[job.status]} dot>
                    {JOB_STATUS_LABELS[job.status]}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate font-medium">{job.title}</span>
                  <span className="text-xs text-muted">
                    {JOB_KIND_LABELS[job.kind]}
                    {job.agentName ? ` · ${job.agentName}` : ""}
                  </span>
                  <span className="text-xs text-muted">
                    {job.status === "queued"
                      ? `prévu ${formatRelativeTime(job.runAt)}`
                      : `${formatDuration(job.startedAt, job.finishedAt)} · tentative ${job.attempts}/${job.maxAttempts}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
