"use client";

import {
  SCHEDULE_FREQUENCIES,
  SCHEDULE_FREQUENCY_LABELS,
  WEEKDAY_LABELS,
  type MissionSchedule,
  type MissionScheduleInput,
  type MissionTemplate,
  type ScheduleFrequency,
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
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";
import { formatDue } from "./format";

export interface ScheduleActions {
  save: (id: string | null, input: MissionScheduleInput) => Promise<ActionResult<{ id: string }>>;
  setEnabled: (id: string, enabled: boolean) => Promise<ActionResult<null>>;
  remove: (id: string) => Promise<ActionResult<null>>;
}

interface Draft {
  name: string;
  templateId: string;
  frequency: ScheduleFrequency;
  weekday: string;
  monthDay: string;
  runTime: string;
}

const emptyDraft = (templateId = ""): Draft => ({
  name: "",
  templateId,
  frequency: "weekly",
  weekday: "1",
  monthDay: "1",
  runTime: "08:00",
});

/** Missions récurrentes : chaque occurrence est créée automatiquement avec les paramètres du modèle. */
export function SchedulesBoard({
  schedules,
  templates,
  canManage,
  timeZone,
  createdNow,
  actions,
}: {
  schedules: MissionSchedule[];
  templates: MissionTemplate[];
  canManage: boolean;
  timeZone?: string | undefined;
  /** Occurrences créées à l'ouverture de la page (rattrapage des échéances passées). */
  createdNow: number;
  actions: ScheduleActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [deleting, setDeleting] = useState<MissionSchedule | null>(null);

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

  const save = () => {
    if (!editing) return;
    const { draft } = editing;
    run(
      () =>
        actions.save(editing.id, {
          name: draft.name,
          templateId: draft.templateId,
          frequency: draft.frequency,
          weekday: draft.frequency === "weekly" ? Number.parseInt(draft.weekday, 10) : null,
          monthDay: draft.frequency === "monthly" ? Number.parseInt(draft.monthDay, 10) : null,
          runTime: draft.runTime,
          timezone: "Europe/Paris",
        }),
      editing.id ? "Récurrence enregistrée" : "Récurrence créée",
      () => setEditing(null),
    );
  };

  const noTemplates = templates.length === 0;

  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {createdNow > 0 ? (
        <Alert tone="info">
          {createdNow === 1
            ? "1 mission récurrente vient d'être créée."
            : `${createdNow} missions récurrentes viennent d'être créées.`}{" "}
          <Link href="/missions" className="underline">
            Voir les missions
          </Link>
        </Alert>
      ) : null}

      {canManage ? (
        <div>
          <Button
            disabled={noTemplates}
            onClick={() => setEditing({ id: null, draft: emptyDraft(templates[0]?.id) })}
          >
            Nouvelle récurrence
          </Button>
          {noTemplates ? (
            <p className="mt-2 text-sm text-muted">
              Une récurrence part d&apos;un modèle :{" "}
              <Link href="/missions/templates" className="underline">
                créez d&apos;abord un modèle de mission
              </Link>
              .
            </p>
          ) : null}
        </div>
      ) : null}

      {schedules.length === 0 ? (
        <Card>
          <EmptyState
            icon="clock"
            title="Aucune mission récurrente"
            description="Programmez une mission quotidienne, hebdomadaire ou mensuelle : elle sera créée toute seule à chaque échéance, avec les paramètres de son modèle."
          />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {schedules.map((schedule) => (
            <li key={schedule.id}>
              <Card>
                <CardHeader
                  title={schedule.name}
                  description={schedule.description}
                  actions={
                    <Badge tone={schedule.isEnabled ? "success" : "neutral"} dot>
                      {schedule.isEnabled ? "Active" : "Suspendue"}
                    </Badge>
                  }
                />
                <CardBody>
                  <p className="text-sm">
                    <strong>Modèle : </strong>
                    <Link href="/missions/templates" className="underline">
                      {schedule.templateName}
                    </Link>
                  </p>
                  <p className="text-sm">
                    <strong>Prochaine occurrence : </strong>
                    {schedule.isEnabled && schedule.nextRunAt
                      ? formatDue(schedule.nextRunAt, timeZone)
                      : "—"}
                  </p>
                  <p className="text-xs text-muted">
                    {schedule.occurrences} occurrence{schedule.occurrences > 1 ? "s" : ""} créée
                    {schedule.occurrences > 1 ? "s" : ""}
                    {schedule.lastRunAt ? (
                      <span title={formatFullDate(schedule.lastRunAt, timeZone)}>
                        {" "}
                        · dernière {formatRelativeTime(schedule.lastRunAt)}
                      </span>
                    ) : null}
                  </p>
                  {canManage ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pending}
                        onClick={() =>
                          run(
                            () => actions.setEnabled(schedule.id, !schedule.isEnabled),
                            schedule.isEnabled ? "Récurrence suspendue" : "Récurrence reprise",
                          )
                        }
                      >
                        {schedule.isEnabled ? "Suspendre" : "Reprendre"}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setEditing({
                            id: schedule.id,
                            draft: {
                              name: schedule.name,
                              templateId: schedule.templateId,
                              frequency: schedule.frequency,
                              weekday: String(schedule.weekday ?? 1),
                              monthDay: String(schedule.monthDay ?? 1),
                              runTime: schedule.runTime,
                            },
                          })
                        }
                      >
                        Modifier
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting(schedule)}>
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
        title={editing?.id ? "Modifier la récurrence" : "Nouvelle mission récurrente"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button
              loading={pending}
              disabled={!editing?.draft.name.trim() || !editing?.draft.templateId}
              onClick={save}
            >
              Enregistrer
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="flex flex-col gap-4">
            <TextField
              label="Nom de la récurrence"
              value={editing.draft.name}
              maxLength={200}
              onChange={(event) =>
                setEditing({ ...editing, draft: { ...editing.draft, name: event.target.value } })
              }
            />
            <Select
              label="Modèle de mission"
              value={editing.draft.templateId}
              onChange={(event) =>
                setEditing({
                  ...editing,
                  draft: { ...editing.draft, templateId: event.target.value },
                })
              }
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                  {template.departmentName ? ` — ${template.departmentName}` : ""}
                </option>
              ))}
            </Select>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Select
                label="Fréquence"
                value={editing.draft.frequency}
                onChange={(event) =>
                  setEditing({
                    ...editing,
                    draft: { ...editing.draft, frequency: event.target.value as ScheduleFrequency },
                  })
                }
              >
                {SCHEDULE_FREQUENCIES.map((value) => (
                  <option key={value} value={value}>
                    {SCHEDULE_FREQUENCY_LABELS[value]}
                  </option>
                ))}
              </Select>
              {editing.draft.frequency === "weekly" ? (
                <Select
                  label="Jour"
                  value={editing.draft.weekday}
                  onChange={(event) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, weekday: event.target.value },
                    })
                  }
                >
                  {WEEKDAY_LABELS.map((label, index) => (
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
                  onChange={(event) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, monthDay: event.target.value },
                    })
                  }
                >
                  {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => (
                    <option key={day} value={day}>
                      {day === 1 ? "1er" : day}
                    </option>
                  ))}
                </Select>
              ) : null}
              <TextField
                label="Heure (Paris)"
                type="time"
                value={editing.draft.runTime}
                onChange={(event) =>
                  setEditing({
                    ...editing,
                    draft: { ...editing.draft, runTime: event.target.value },
                  })
                }
              />
            </div>
            {editing.draft.frequency === "monthly" && Number(editing.draft.monthDay) > 28 ? (
              <p className="text-xs text-muted">
                Dans les mois plus courts, l&apos;occurrence tombe le dernier jour du mois.
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Supprimer cette récurrence ?"
        description="Les missions déjà créées sont conservées ; plus aucune nouvelle occurrence ne sera créée."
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
                  "Récurrence supprimée",
                  () => setDeleting(null),
                )
              }
            >
              Supprimer
            </Button>
          </>
        }
      />
    </div>
  );
}
