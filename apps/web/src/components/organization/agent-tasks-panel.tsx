"use client";

import {
  AVAILABILITY_LABELS,
  MISSION_LEVEL_LABELS,
  missionStatusMeta,
  type AgentTask,
  type AgentTaskList,
  type Availability,
} from "@primeo/shared";
import { Alert, Badge, EmptyState, ProgressBar, Skeleton } from "@primeo/ui";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatRelativeTime } from "@/utils/relative-time";

export type LoadAgentTasks = (agentId: string) => Promise<ActionResult<AgentTaskList>>;

export const AVAILABILITY_TONE: Record<Availability, "success" | "warning" | "neutral"> = {
  available: "success",
  busy: "warning",
  unavailable: "neutral",
};

const OPEN = new Set(["pending", "in_progress", "blocked", "awaiting_approval"]);

/**
 * Tâches d'un agent : en cours, puis historique avec le résultat remis. Chargées à l'ouverture ;
 * l'appelant fournit `key={agentId}` pour repartir de zéro quand on change d'agent.
 */
export function AgentTasksPanel({
  agentId,
  agentName,
  load,
}: {
  agentId: string;
  agentName: string;
  load: LoadAgentTasks;
}) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | { status: "ready"; tasks: AgentTask[] }
  >({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    void load(agentId).then((result) => {
      if (cancelled) return;
      setState(
        result.ok
          ? { status: "ready", tasks: result.data.items }
          : { status: "error", message: result.message },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [agentId, load]);

  if (state.status === "loading")
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    );
  if (state.status === "error") return <Alert tone="danger">{state.message}</Alert>;
  if (state.tasks.length === 0)
    return (
      <EmptyState
        icon="missions"
        title="Aucune tâche"
        description={`${agentName} n'a encore reçu aucune tâche.`}
      />
    );

  const current = state.tasks.filter((t) => OPEN.has(t.status));
  const history = state.tasks.filter((t) => !OPEN.has(t.status));
  return (
    <div className="flex flex-col gap-6">
      <TaskGroup title="En cours" tasks={current} empty="Aucune tâche en cours." />
      <TaskGroup title="Historique et résultats" tasks={history} empty="Pas encore d'historique." />
    </div>
  );
}

function TaskGroup({ title, tasks, empty }: { title: string; tasks: AgentTask[]; empty: string }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <h4 className="text-sm font-semibold text-ink">
        {title} <span className="font-normal text-subtle">({tasks.length})</span>
      </h4>
      {tasks.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {tasks.map((task) => (
            <li key={task.id}>
              <TaskCard task={task} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TaskCard({ task }: { task: AgentTask }) {
  const meta = missionStatusMeta(task.status);
  const [open, setOpen] = useState(false);
  const hasResult = Boolean(task.resultSummary);
  return (
    <div className="rounded-xl border border-line/80 bg-surface-muted p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="tabular text-xs text-subtle">{task.reference}</p>
          <Link
            href={`/missions/${task.id}`}
            className="text-sm font-semibold text-ink hover:underline"
          >
            {task.title}
          </Link>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {task.level ? (
            <Badge tone={task.level === 3 ? "brand" : "violet"}>
              {MISSION_LEVEL_LABELS[task.level]}
            </Badge>
          ) : null}
          <Badge tone={meta.tone} dot>
            {meta.label}
          </Badge>
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">
        Confiée par {task.assignedBy}
        {task.parentReference ? ` · sous-mission de ${task.parentReference}` : ""} ·{" "}
        <time dateTime={task.createdAt} suppressHydrationWarning>
          {formatRelativeTime(task.createdAt)}
        </time>
      </p>
      <div className="mt-3">
        <ProgressBar label="Avancement" value={task.progress} showValue />
      </div>
      {hasResult ? (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="text-sm font-medium text-brand-ink underline"
          >
            {open ? "Masquer le résultat" : "Voir le résultat remis"}
          </button>
          {open ? (
            <div className="mt-2 flex flex-col gap-2 rounded-lg bg-surface p-3 text-sm text-ink">
              <p>{task.resultSummary}</p>
              {task.result ? (
                <pre className="max-h-64 overflow-auto rounded-md bg-surface-muted p-2 text-xs whitespace-pre-wrap text-muted">
                  {JSON.stringify(task.result, null, 2)}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function AvailabilityBadge({ value }: { value: Availability }) {
  return (
    <Badge tone={AVAILABILITY_TONE[value]} dot>
      {AVAILABILITY_LABELS[value]}
    </Badge>
  );
}
