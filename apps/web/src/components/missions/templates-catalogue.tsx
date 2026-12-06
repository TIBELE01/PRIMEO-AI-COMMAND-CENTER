"use client";

import {
  MISSION_PRIORITIES,
  MISSION_PRIORITY_META,
  MISSION_ROLE_LABELS,
  type MissionAssignmentInput,
  type MissionPriority,
  type MissionTemplate,
  type MissionTemplateInput,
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
  Textarea,
  useToast,
} from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { DirectorPicker, normalizeAssignments, type PickerAgent } from "./director-picker";
import { MissionPriorityBadge } from "./badges";
import { localInputToIso } from "./format";

export interface TemplateActions {
  create: (input: MissionTemplateInput) => Promise<ActionResult<MissionTemplate>>;
  update: (id: string, input: MissionTemplateInput) => Promise<ActionResult<MissionTemplate>>;
  remove: (id: string) => Promise<ActionResult<null>>;
  launch: (id: string, dueAt: string | null) => Promise<ActionResult<{ id: string }>>;
}

export interface DepartmentOption {
  id: string;
  name: string;
}

const NO_DEPARTMENT = "__none__";

interface Draft {
  name: string;
  description: string;
  departmentId: string;
  title: string;
  missionDescription: string;
  objective: string;
  deliverable: string;
  priority: MissionPriority;
  dueOffsetDays: string;
  assignments: MissionAssignmentInput[];
}

const emptyDraft = (departmentId = ""): Draft => ({
  name: "",
  description: "",
  departmentId,
  title: "",
  missionDescription: "",
  objective: "",
  deliverable: "",
  priority: "normal",
  dueOffsetDays: "",
  assignments: [],
});

const draftOf = (template: MissionTemplate): Draft => ({
  name: template.name,
  description: template.description ?? "",
  departmentId: template.departmentId ?? "",
  title: template.title,
  missionDescription: template.missionDescription ?? "",
  objective: template.objective ?? "",
  deliverable: template.deliverable ?? "",
  priority: template.priority,
  dueOffsetDays: template.dueOffsetDays ? String(template.dueOffsetDays) : "",
  assignments: template.assignments.map((a) => ({ agentId: a.agentId, role: a.role })),
});

function toInput(draft: Draft): MissionTemplateInput {
  const days = Number.parseInt(draft.dueOffsetDays, 10);
  return {
    name: draft.name,
    description: draft.description || null,
    departmentId: draft.departmentId || null,
    title: draft.title,
    missionDescription: draft.missionDescription || null,
    objective: draft.objective || null,
    deliverable: draft.deliverable || null,
    priority: draft.priority,
    dueOffsetDays: Number.isFinite(days) && days > 0 ? days : null,
    assignments: draft.assignments,
  };
}

/** Catalogue des modèles de mission, classés par direction : consulter, modifier, lancer, supprimer. */
export function TemplatesCatalogue({
  templates,
  agents,
  departments,
  canManage,
  actions,
}: {
  templates: MissionTemplate[];
  agents: PickerAgent[];
  departments: DepartmentOption[];
  canManage: boolean;
  actions: TemplateActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [launching, setLaunching] = useState<MissionTemplate | null>(null);
  const [dueAt, setDueAt] = useState("");
  const [deleting, setDeleting] = useState<MissionTemplate | null>(null);
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => {
    const map = new Map<string, { name: string; items: MissionTemplate[] }>();
    for (const template of templates) {
      const key = template.departmentId ?? NO_DEPARTMENT;
      const group = map.get(key) ?? {
        name: template.departmentName ?? "Sans direction",
        items: [],
      };
      group.items.push(template);
      map.set(key, group);
    }
    return [...map.entries()]
      .map(([key, value]) => ({ key, ...value }))
      .sort((a, b) =>
        a.key === NO_DEPARTMENT
          ? 1
          : b.key === NO_DEPARTMENT
            ? -1
            : a.name.localeCompare(b.name, "fr"),
      );
  }, [templates]);

  const run = <T,>(fn: () => Promise<ActionResult<T>>, success: string, after?: (d: T) => void) => {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.(result.data);
        router.refresh();
      } else setError(result.message);
    });
  };

  const needle = filter.trim().toLocaleLowerCase("fr");
  const visible = (items: MissionTemplate[]) =>
    needle
      ? items.filter((t) =>
          `${t.name} ${t.title} ${t.description ?? ""}`.toLocaleLowerCase("fr").includes(needle),
        )
      : items;

  const save = () => {
    if (!editing) return;
    const input = toInput(editing.draft);
    run(
      () => (editing.id ? actions.update(editing.id, input) : actions.create(input)),
      editing.id ? "Modèle enregistré" : "Modèle créé",
      () => setEditing(null),
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <TextField
            label="Rechercher un modèle"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
        {canManage ? (
          <Button onClick={() => setEditing({ id: null, draft: emptyDraft() })}>
            Nouveau modèle
          </Button>
        ) : null}
      </div>

      {templates.length === 0 ? (
        <Card>
          <EmptyState
            icon="missions"
            title="Aucun modèle de mission"
            description="Enregistrez une mission type depuis sa page (« Enregistrer comme modèle ») ou créez un modèle ici, puis relancez-le en un clic."
            actions={
              canManage ? (
                <Button onClick={() => setEditing({ id: null, draft: emptyDraft() })}>
                  Nouveau modèle
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        groups.map((group) => {
          const items = visible(group.items);
          if (items.length === 0) return null;
          return (
            <section
              key={group.key}
              aria-label={`Direction ${group.name}`}
              className="flex flex-col gap-3"
            >
              <h2 className="text-base font-semibold tracking-tight">
                {group.name}{" "}
                <span className="text-sm font-normal text-muted">({items.length})</span>
              </h2>
              <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {items.map((template) => (
                  <li key={template.id}>
                    <Card>
                      <CardHeader
                        title={template.name}
                        {...(template.description ? { description: template.description } : {})}
                      />
                      <CardBody>
                        <p className="text-sm">
                          <strong>Titre : </strong>
                          {template.title}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <MissionPriorityBadge priority={template.priority} />
                          {template.dueOffsetDays ? (
                            <Badge tone="neutral">Échéance : +{template.dueOffsetDays} j</Badge>
                          ) : null}
                          {template.assignments.map((a) => (
                            <Badge key={a.agentId} tone={a.role === "lead" ? "brand" : "neutral"}>
                              {a.displayName ?? "Agent"} · {MISSION_ROLE_LABELS[a.role]}
                            </Badge>
                          ))}
                        </div>
                        {template.deliverable ? (
                          <p className="text-sm text-muted">Livrable : {template.deliverable}</p>
                        ) : null}
                        {canManage ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              size="sm"
                              onClick={() => {
                                setDueAt("");
                                setLaunching(template);
                              }}
                            >
                              Lancer une mission
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setEditing({ id: template.id, draft: draftOf(template) })
                              }
                            >
                              Modifier
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setDeleting(template)}>
                              Supprimer
                            </Button>
                          </div>
                        ) : null}
                      </CardBody>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.id ? "Modifier le modèle" : "Nouveau modèle de mission"}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button
              loading={pending}
              disabled={!editing?.draft.name.trim() || !editing?.draft.title.trim()}
              onClick={save}
            >
              Enregistrer
            </Button>
          </>
        }
      >
        {editing ? (
          <TemplateFields
            draft={editing.draft}
            onChange={(draft) => setEditing({ ...editing, draft })}
            agents={agents}
            departments={departments}
          />
        ) : null}
      </Modal>

      <Modal
        open={launching !== null}
        onClose={() => setLaunching(null)}
        title={`Lancer « ${launching?.name ?? ""} »`}
        description="Une nouvelle mission est créée avec les paramètres du modèle."
        footer={
          <>
            <Button variant="ghost" onClick={() => setLaunching(null)}>
              Annuler
            </Button>
            <Button
              loading={pending}
              onClick={() =>
                launching &&
                run(
                  () => actions.launch(launching.id, localInputToIso(dueAt)),
                  "Mission créée",
                  (created) => {
                    setLaunching(null);
                    router.push(`/missions/${created.id}`);
                  },
                )
              }
            >
              Créer la mission
            </Button>
          </>
        }
      >
        <TextField
          label={
            launching?.dueOffsetDays
              ? `Échéance (par défaut : +${launching.dueOffsetDays} jours)`
              : "Échéance (facultative)"
          }
          type="datetime-local"
          value={dueAt}
          onChange={(event) => setDueAt(event.target.value)}
        />
      </Modal>

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Supprimer ce modèle ?"
        description="Les récurrences qui l'utilisent sont supprimées aussi ; les missions déjà créées restent."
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
                  "Modèle supprimé",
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

function TemplateFields({
  draft,
  onChange,
  agents,
  departments,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  agents: PickerAgent[];
  departments: DepartmentOption[];
}) {
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    onChange({ ...draft, [key]: value });
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label="Nom du modèle"
          value={draft.name}
          maxLength={200}
          onChange={(event) => set("name", event.target.value)}
        />
        <Select
          label="Direction"
          value={draft.departmentId}
          onChange={(event) => set("departmentId", event.target.value)}
        >
          <option value="">Sans direction</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </Select>
      </div>
      <Textarea
        label="Description du modèle (facultative)"
        rows={2}
        value={draft.description}
        onChange={(event) => set("description", event.target.value)}
      />
      <TextField
        label="Titre de la mission créée"
        value={draft.title}
        maxLength={300}
        onChange={(event) => set("title", event.target.value)}
      />
      <Textarea
        label="Description de la mission"
        rows={4}
        value={draft.missionDescription}
        onChange={(event) => set("missionDescription", event.target.value)}
      />
      <Textarea
        label="Objectif"
        rows={2}
        value={draft.objective}
        onChange={(event) => set("objective", event.target.value)}
      />
      <Textarea
        label="Livrable attendu"
        rows={2}
        value={draft.deliverable}
        onChange={(event) => set("deliverable", event.target.value)}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          label="Priorité"
          value={draft.priority}
          onChange={(event) => set("priority", event.target.value as MissionPriority)}
        >
          {MISSION_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {MISSION_PRIORITY_META[priority].label}
            </option>
          ))}
        </Select>
        <TextField
          label="Échéance : jours après le lancement"
          type="number"
          min={1}
          max={730}
          value={draft.dueOffsetDays}
          onChange={(event) => set("dueOffsetDays", event.target.value)}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Directeurs</legend>
        <DirectorPicker
          agents={agents}
          value={draft.assignments}
          onChange={(next) => set("assignments", normalizeAssignments(next))}
        />
      </fieldset>
    </div>
  );
}
