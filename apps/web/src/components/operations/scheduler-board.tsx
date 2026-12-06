"use client";

import {
  describeScheduledTask,
  INDICATORS,
  INDICATOR_LABELS,
  JOB_KIND_LABELS,
  REPORT_PERIODS,
  TASK_FREQUENCIES,
  TASK_FREQUENCY_LABELS,
  type Indicator,
  type JobKind,
  type ScheduledTask,
  type ScheduledTaskInput,
  type TaskFrequency,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Modal,
  Select,
  TextField,
  useToast,
} from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";

export interface SchedulerActions {
  save: (id: string | null, input: ScheduledTaskInput) => Promise<ActionResult<{ id: string }>>;
  setEnabled: (id: string, enabled: boolean) => Promise<ActionResult<null>>;
  run: (id: string) => Promise<ActionResult<{ id: string }>>;
  remove: (id: string) => Promise<ActionResult<null>>;
}

const SCHEDULABLE: JobKind[] = ["periodic_report", "indicator_watch", "consistency_check"];
const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const PERIOD_LABELS = { daily: "Quotidien", weekly: "Hebdomadaire", monthly: "Mensuel" } as const;

interface Draft {
  name: string;
  kind: JobKind;
  frequency: TaskFrequency;
  intervalMinutes: string;
  weekday: string;
  monthDay: string;
  runTime: string;
  period: string;
  indicator: Indicator;
  operator: "gt" | "lt";
  threshold: string;
}

const emptyDraft = (): Draft => ({
  name: "",
  kind: "periodic_report",
  frequency: "weekly",
  intervalMinutes: "60",
  weekday: "1",
  monthDay: "1",
  runTime: "08:00",
  period: "weekly",
  indicator: "late_missions",
  operator: "gt",
  threshold: "0",
});

const draftOf = (task: ScheduledTask): Draft => ({
  ...emptyDraft(),
  name: task.name,
  kind: task.kind,
  frequency: task.frequency,
  intervalMinutes: String(task.intervalMinutes ?? 60),
  weekday: String(task.weekday ?? 1),
  monthDay: String(task.monthDay ?? 1),
  runTime: task.runTime,
  period: String(task.payload.period ?? "weekly"),
  indicator: (task.payload.indicator as Indicator | undefined) ?? "late_missions",
  operator: task.payload.operator === "lt" ? "lt" : "gt",
  threshold: String(task.payload.threshold ?? 0),
});

function toInput(draft: Draft): ScheduledTaskInput {
  const payload =
    draft.kind === "periodic_report"
      ? { period: draft.period }
      : draft.kind === "indicator_watch"
        ? {
            indicator: draft.indicator,
            operator: draft.operator,
            threshold: Number(draft.threshold),
          }
        : {};
  return {
    name: draft.name,
    kind: draft.kind,
    payload,
    frequency: draft.frequency,
    ...(draft.frequency === "interval"
      ? { intervalMinutes: Number.parseInt(draft.intervalMinutes, 10) }
      : {}),
    ...(draft.frequency === "weekly" ? { weekday: Number.parseInt(draft.weekday, 10) } : {}),
    ...(draft.frequency === "monthly" ? { monthDay: Number.parseInt(draft.monthDay, 10) } : {}),
    runTime: draft.runTime,
    timezone: "Europe/Paris",
  };
}

/** Planificateur : rapports périodiques, surveillance d'indicateurs et contrôles de cohérence. */
export function SchedulerBoard({
  tasks,
  canManage,
  actions,
}: {
  tasks: ScheduledTask[];
  canManage: boolean;
  actions: SchedulerActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [deleting, setDeleting] = useState<ScheduledTask | null>(null);

  const run = <T,>(fn: () => Promise<ActionResult<T>>, success: string, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.();
        router.refresh();
      } else setError(result.message);
    });
  };

  const patch = (change: Partial<Draft>) =>
    editing && setEditing({ ...editing, draft: { ...editing.draft, ...change } });

  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {canManage ? (
        <div>
          <Button onClick={() => setEditing({ id: null, draft: emptyDraft() })}>
            Nouvelle tâche planifiée
          </Button>
        </div>
      ) : null}

      {tasks.length === 0 ? (
        <Card>
          <EmptyState
            icon="clock"
            title="Aucune tâche planifiée"
            description="Planifiez un rapport périodique, la surveillance d'un indicateur ou un contrôle de cohérence : le planificateur les déclenche seul, et les relance en cas d'échec selon la politique du type de traitement."
          />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {tasks.map((task) => (
            <li key={task.id}>
              <Card>
                <CardHeader
                  title={task.name}
                  description={`${JOB_KIND_LABELS[task.kind]} · ${describeScheduledTask(task)}`}
                  actions={
                    <Badge tone={task.isEnabled ? "success" : "neutral"} dot>
                      {task.isEnabled ? "Active" : "Suspendue"}
                    </Badge>
                  }
                />
                <CardBody>
                  <p className="text-sm">
                    <strong>Prochaine exécution : </strong>
                    {task.isEnabled && task.nextRunAt ? formatFullDate(task.nextRunAt) : "—"}
                  </p>
                  <p className="text-xs text-muted">
                    {task.lastRunAt
                      ? `Dernière exécution ${formatRelativeTime(task.lastRunAt)}`
                      : "Jamais exécutée"}
                    {task.lastStatus === "failed" ? " · en échec" : ""}
                    {task.consecutiveFailures > 0
                      ? ` · ${task.consecutiveFailures} échec(s) de suite`
                      : ""}
                  </p>
                  {task.consecutiveFailures >= 3 ? (
                    <Alert tone="warning">
                      Cette tâche échoue de façon répétée : vérifiez son dernier traitement.
                    </Alert>
                  ) : null}
                  {canManage ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={pending}
                        onClick={() => run(() => actions.run(task.id), "Tâche mise en file")}
                      >
                        Exécuter maintenant
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pending}
                        onClick={() =>
                          run(
                            () => actions.setEnabled(task.id, !task.isEnabled),
                            task.isEnabled ? "Tâche suspendue" : "Tâche reprise",
                          )
                        }
                      >
                        {task.isEnabled ? "Suspendre" : "Reprendre"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditing({ id: task.id, draft: draftOf(task) })}
                      >
                        Modifier
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(task)}>
                        Supprimer
                      </Button>
                    </div>
                  ) : null}
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.id ? "Modifier la tâche" : "Nouvelle tâche planifiée"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button
              loading={pending}
              disabled={!editing?.draft.name.trim()}
              onClick={() =>
                editing &&
                run(
                  () => actions.save(editing.id, toInput(editing.draft)),
                  "Tâche enregistrée",
                  () => setEditing(null),
                )
              }
            >
              Enregistrer
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="flex flex-col gap-4">
            <TextField
              label="Nom"
              value={editing.draft.name}
              maxLength={200}
              onChange={(event) => patch({ name: event.target.value })}
            />
            <Select
              label="Type"
              value={editing.draft.kind}
              onChange={(event) => patch({ kind: event.target.value as JobKind })}
            >
              {SCHEDULABLE.map((kind) => (
                <option key={kind} value={kind}>
                  {JOB_KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
            {editing.draft.kind === "periodic_report" ? (
              <Select
                label="Période du rapport"
                value={editing.draft.period}
                onChange={(event) => patch({ period: event.target.value })}
              >
                {REPORT_PERIODS.map((period) => (
                  <option key={period} value={period}>
                    {PERIOD_LABELS[period]}
                  </option>
                ))}
              </Select>
            ) : null}
            {editing.draft.kind === "indicator_watch" ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Select
                  label="Indicateur"
                  value={editing.draft.indicator}
                  onChange={(event) => patch({ indicator: event.target.value as Indicator })}
                >
                  {INDICATORS.map((indicator) => (
                    <option key={indicator} value={indicator}>
                      {INDICATOR_LABELS[indicator]}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Alerter si"
                  value={editing.draft.operator}
                  onChange={(event) => patch({ operator: event.target.value as "gt" | "lt" })}
                >
                  <option value="gt">supérieur à</option>
                  <option value="lt">inférieur à</option>
                </Select>
                <TextField
                  label="Seuil"
                  type="number"
                  value={editing.draft.threshold}
                  onChange={(event) => patch({ threshold: event.target.value })}
                />
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Select
                label="Fréquence"
                value={editing.draft.frequency}
                onChange={(event) => patch({ frequency: event.target.value as TaskFrequency })}
              >
                {TASK_FREQUENCIES.map((value) => (
                  <option key={value} value={value}>
                    {TASK_FREQUENCY_LABELS[value]}
                  </option>
                ))}
              </Select>
              {editing.draft.frequency === "interval" ? (
                <TextField
                  label="Minutes (5 à 10 080)"
                  type="number"
                  value={editing.draft.intervalMinutes}
                  onChange={(event) => patch({ intervalMinutes: event.target.value })}
                />
              ) : (
                <TextField
                  label="Heure"
                  type="time"
                  value={editing.draft.runTime}
                  onChange={(event) => patch({ runTime: event.target.value })}
                />
              )}
              {editing.draft.frequency === "weekly" ? (
                <Select
                  label="Jour"
                  value={editing.draft.weekday}
                  onChange={(event) => patch({ weekday: event.target.value })}
                >
                  {WEEKDAYS.map((label, index) => (
                    <option key={label} value={index + 1}>
                      {label}
                    </option>
                  ))}
                </Select>
              ) : null}
              {editing.draft.frequency === "monthly" ? (
                <Select
                  label="Jour du mois"
                  value={editing.draft.monthDay}
                  onChange={(event) => patch({ monthDay: event.target.value })}
                >
                  {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
                    <option key={day} value={day}>
                      {day}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
            <p className="text-xs text-muted">Fuseau horaire : Europe/Paris.</p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Supprimer cette tâche ?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              loading={pending}
              onClick={() =>
                deleting &&
                run(
                  () => actions.remove(deleting.id),
                  "Tâche supprimée",
                  () => setDeleting(null),
                )
              }
            >
              Supprimer
            </Button>
          </>
        }
      >
        <p className="text-sm">
          « {deleting?.name} » ne sera plus déclenchée. Les traitements déjà exécutés sont
          conservés.
        </p>
      </Modal>
    </div>
  );
}
