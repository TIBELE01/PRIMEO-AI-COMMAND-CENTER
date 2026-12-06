"use client";

import {
  OBJECTIVE_STATUSES,
  OBJECTIVE_STATUS_LABELS,
  type Objective,
  type ObjectiveCreate,
  type ObjectiveStatus,
  type ObjectiveUpdate,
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
  TextField,
  Textarea,
  useToast,
} from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatDay } from "./labels";

export interface ObjectivesActions {
  add: (input: ObjectiveCreate) => Promise<ActionResult<Objective>>;
  update: (id: string, patch: ObjectiveUpdate) => Promise<ActionResult<Objective>>;
  remove: (id: string) => Promise<ActionResult<unknown>>;
}

const TONE: Record<ObjectiveStatus, "neutral" | "brand" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  active: "brand",
  achieved: "success",
  missed: "danger",
  cancelled: "neutral",
};

const today = () => new Date().toISOString().slice(0, 10);
const inThreeMonths = () => {
  const date = new Date();
  date.setMonth(date.getMonth() + 3);
  return date.toISOString().slice(0, 10);
};

export function AgentObjectives({
  initial,
  canManage,
  actions,
}: {
  initial: Objective[];
  canManage: boolean;
  actions: ObjectivesActions;
}) {
  const { toast } = useToast();
  const [objectives, setObjectives] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    title: "",
    description: "",
    periodStart: today(),
    periodEnd: inThreeMonths(),
  });

  function add(event: FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await actions.add({
        title: form.title,
        description: form.description || null,
        periodStart: form.periodStart,
        periodEnd: form.periodEnd,
        status: "active",
      });
      if (result.ok) {
        setError(null);
        setObjectives((current) => [result.data, ...current]);
        setForm({ ...form, title: "", description: "" });
        toast({ title: "Objectif ajouté", tone: "success" });
      } else setError(result.message);
    });
  }

  function changeStatus(objective: Objective, status: ObjectiveStatus) {
    startTransition(async () => {
      const result = await actions.update(objective.id, { status });
      if (result.ok) {
        setError(null);
        setObjectives((current) =>
          current.map((item) => (item.id === objective.id ? result.data : item)),
        );
      } else setError(result.message);
    });
  }

  function remove(objective: Objective) {
    startTransition(async () => {
      const result = await actions.remove(objective.id);
      if (result.ok) {
        setError(null);
        setObjectives((current) => current.filter((item) => item.id !== objective.id));
        toast({ title: "Objectif supprimé", tone: "success" });
      } else setError(result.message);
    });
  }

  return (
    <Card>
      <CardHeader
        title="Objectifs"
        description="Ce que l'agent doit atteindre, sur une période donnée."
      />
      <CardBody>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {canManage ? (
          <form
            onSubmit={add}
            noValidate
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            aria-label="Nouvel objectif"
          >
            <div className="sm:col-span-2">
              <TextField
                label="Nouvel objectif"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                maxLength={200}
                required
              />
            </div>
            <div className="sm:col-span-2">
              <Textarea
                label="Description (facultatif)"
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                maxLength={2000}
              />
            </div>
            <TextField
              label="Début"
              type="date"
              value={form.periodStart}
              onChange={(e) => setForm({ ...form, periodStart: e.target.value })}
              required
            />
            <TextField
              label="Fin"
              type="date"
              value={form.periodEnd}
              onChange={(e) => setForm({ ...form, periodEnd: e.target.value })}
              required
            />
            <div>
              <Button type="submit" loading={pending} disabled={form.title.trim() === ""}>
                Ajouter l&apos;objectif
              </Button>
            </div>
          </form>
        ) : null}

        {objectives.length === 0 ? (
          <EmptyState
            title="Aucun objectif"
            description="Cet agent n'a pas encore d'objectif défini."
          />
        ) : (
          <ul className="divide-y divide-line">
            {objectives.map((objective) => (
              <li
                key={objective.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">{objective.title}</p>
                  {objective.description ? (
                    <p className="text-sm text-muted">{objective.description}</p>
                  ) : null}
                  <p className="text-xs text-subtle">
                    Du {formatDay(objective.periodStart)} au {formatDay(objective.periodEnd)}
                  </p>
                </div>
                {canManage ? (
                  <div className="flex items-end gap-2">
                    <Select
                      label="Statut"
                      value={objective.status}
                      onChange={(e) => changeStatus(objective, e.target.value as ObjectiveStatus)}
                    >
                      {OBJECTIVE_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {OBJECTIVE_STATUS_LABELS[status]}
                        </option>
                      ))}
                    </Select>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => remove(objective)}
                      aria-label={`Supprimer l'objectif ${objective.title}`}
                    >
                      Supprimer
                    </Button>
                  </div>
                ) : (
                  <Badge tone={TONE[objective.status]}>
                    {OBJECTIVE_STATUS_LABELS[objective.status]}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
