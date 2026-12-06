"use client";

import {
  JOB_KIND_LABELS,
  JOB_STATUS_LABELS,
  type JobDetail as JobDetailData,
} from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, CardHeader, useToast } from "@primeo/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate } from "@/utils/relative-time";
import { formatDuration, JOB_STATUS_TONE } from "./format";
import { useLive } from "./use-live";

export interface JobDetailActions {
  refresh: (id: string) => Promise<ActionResult<JobDetailData>>;
  cancel: (id: string) => Promise<ActionResult<null>>;
  retry: (id: string) => Promise<ActionResult<null>>;
}

const LEVEL_TONE = { info: "neutral", warn: "warning", error: "danger" } as const;

/** Un traitement : statut, résultat, journal d'exécution étape par étape (actualisé tant qu'il n'est pas terminé). */
export function JobDetail({
  initial,
  canManage,
  actions,
}: {
  initial: JobDetailData;
  canManage: boolean;
  actions: JobDetailActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const id = initial.job.id;
  const live = initial.job.status === "queued" || initial.job.status === "running";
  const { data, refresh } = useLive(initial, () => actions.refresh(id), 2000, id);
  const { job, logs } = data;
  const active = job.status === "queued" || job.status === "running";
  void live;

  const run = (fn: () => Promise<ActionResult<null>>, success: string) => {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        refresh();
        router.refresh();
      } else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/operations" className="text-sm text-muted underline">
          ← Tous les traitements
        </Link>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Card>
        <CardHeader
          title={job.title}
          description={`${JOB_KIND_LABELS[job.kind]}${job.agentName ? ` · ${job.agentName}` : ""}`}
          actions={
            <Badge tone={JOB_STATUS_TONE[job.status]} dot>
              {JOB_STATUS_LABELS[job.status]}
            </Badge>
          }
        />
        <CardBody>
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted">Tentative</dt>
              <dd>
                {job.attempts} / {job.maxAttempts}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Durée</dt>
              <dd>{formatDuration(job.startedAt, job.finishedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">Dernier battement</dt>
              <dd>{job.heartbeatAt ? formatFullDate(job.heartbeatAt) : "—"}</dd>
            </div>
            <div>
              <dt className="text-muted">Pris en charge par</dt>
              <dd>{job.lockedBy ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted">Prévu</dt>
              <dd>{formatFullDate(job.runAt)}</dd>
            </div>
            {job.missionId ? (
              <div>
                <dt className="text-muted">Mission</dt>
                <dd>
                  <Link href={`/missions/${job.missionId}`} className="underline">
                    Ouvrir la mission
                  </Link>
                </dd>
              </div>
            ) : null}
          </dl>
          {job.error ? (
            <Alert tone="danger" title="Dernière erreur">
              {job.error}
            </Alert>
          ) : null}
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              {active ? (
                <Button
                  variant="secondary"
                  loading={pending}
                  onClick={() => run(() => actions.cancel(id), "Traitement annulé")}
                >
                  Annuler
                </Button>
              ) : null}
              {job.status === "failed" || job.status === "cancelled" ? (
                <Button
                  loading={pending}
                  onClick={() => run(() => actions.retry(id), "Traitement relancé")}
                >
                  Relancer
                </Button>
              ) : null}
            </div>
          ) : null}
        </CardBody>
      </Card>

      {job.result ? (
        <Card>
          <CardHeader title="Résultat" />
          <CardBody>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-surface-muted p-3 text-xs">
              {JSON.stringify(job.result, null, 2)}
            </pre>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="Journal d'exécution"
          description={active ? "Actualisé toutes les 2 secondes." : undefined}
        />
        {logs.length === 0 ? (
          <CardBody>
            <p className="text-sm text-muted">Aucune étape consignée pour l&apos;instant.</p>
          </CardBody>
        ) : (
          <ol className="divide-y divide-line">
            {logs.map((log) => (
              <li key={log.id} className="flex flex-col gap-1 px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={LEVEL_TONE[log.level]}>{log.step}</Badge>
                  <span className="text-xs text-muted">{formatFullDate(log.at)}</span>
                </div>
                <p>{log.message}</p>
                {Object.keys(log.data).length > 0 ? (
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-surface-muted p-2 text-xs text-muted">
                    {JSON.stringify(log.data, null, 2)}
                  </pre>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
