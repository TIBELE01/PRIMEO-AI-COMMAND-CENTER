"use client";

import {
  MISSION_ROLE_LABELS,
  MISSION_LIFECYCLE_STEPS,
  MISSION_PRIORITIES,
  MISSION_PRIORITY_META,
  isTerminalMissionStatus,
  missionStatusMeta,
  missionStepIndex,
  missionTransitionRule,
  type Mission,
  type MissionAssignmentInput,
  type MissionAssignments,
  type MissionDeliverableReview,
  type MissionDeliverableSubmit,
  type MissionTemplate,
  type MissionTemplateFromMission,
  type MissionPriority,
  type MissionStatus,
  type MissionStatusChange,
  type MissionUpdate,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Modal,
  ProgressBar,
  Select,
  TextField,
  Textarea,
  cx,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";
import { DirectorPicker, normalizeAssignments, type PickerAgent } from "./director-picker";
import { MissionPriorityBadge, MissionStatusBadge } from "./badges";
import { DeliverableView } from "./deliverable-card";
import { ReviewControls, SubmitDeliverableModal } from "./deliverable-forms";
import { DiscussionPanel, type DiscussionActions } from "./discussion-panel";
import { formatDue, isoToLocalInput, localInputToIso } from "./format";

export interface MissionDetailActions {
  update: (patch: MissionUpdate) => Promise<ActionResult<Mission>>;
  assign: (body: MissionAssignments) => Promise<ActionResult<Mission>>;
  changeStatus: (body: MissionStatusChange) => Promise<ActionResult<Mission>>;
  execute: () => Promise<ActionResult<{ threadId: string; messageId: string }>>;
  remove: () => Promise<ActionResult<null>>;
  submitDeliverable: (body: MissionDeliverableSubmit) => Promise<ActionResult<{ id: string }>>;
  reviewDeliverable: (
    deliverableId: string,
    body: MissionDeliverableReview,
  ) => Promise<ActionResult<null>>;
  saveAsTemplate: (body: MissionTemplateFromMission) => Promise<ActionResult<MissionTemplate>>;
  discussion: DiscussionActions;
}

const EVENT_LABELS: Record<string, string> = {
  created: "Mission créée",
  status_changed: "Changement de statut",
  assigned: "Directeurs assignés",
  updated: "Mission modifiée",
  comment: "Commentaire",
  progress: "Avancement mis à jour",
  ready: "Mission assignée",
  started: "Exécution démarrée",
  unblocked: "Mission débloquée",
  submitted: "Livrable soumis",
  revision_requested: "Reprise demandée",
  validated: "Livrable validé",
  closed: "Mission clôturée",
  unassigned: "Directeur retiré",
  role_changed: "Rôle modifié",
};

/** Les notes écrites par la base citent le rôle en anglais : on les affiche en français. */
const ROLE_WORDS: Record<string, string> = {
  lead: "responsable",
  contributor: "contributeur",
  reviewer: "relecteur",
};
const frenchNote = (note: string) =>
  note.replace(/\((lead|contributor|reviewer)\)/g, (_, role: string) => `(${ROLE_WORDS[role]})`);

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

/** Frise du cycle de vie : création → assignation → exécution → soumission → validation → clôture. */
function Lifecycle({ status }: { status: string }) {
  const current = missionStepIndex(status);
  const off = current === -1;
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-2" aria-label="Cycle de vie">
      {MISSION_LIFECYCLE_STEPS.map((step, index) => {
        const finished = status === "completed";
        const done = !off && (finished || index < current);
        const active = !off && !finished && index === current;
        return (
          <li
            key={step.status}
            aria-current={active ? "step" : undefined}
            className={cx(
              "flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium",
              active && "border-brand bg-brand/10 text-brand",
              done && "border-success/40 text-success",
              !active && !done && "border-border text-muted",
            )}
          >
            <span aria-hidden>{done ? "✓" : index + 1}</span>
            {step.label}
          </li>
        );
      })}
    </ol>
  );
}

export function MissionDetail({
  mission,
  agents,
  canManage,
  timeZone,
  actions,
}: {
  mission: Mission;
  agents: PickerAgent[];
  canManage: boolean;
  timeZone?: string | undefined;
  actions: MissionDetailActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [transition, setTransition] = useState<MissionStatus | null>(null);
  const [note, setNote] = useState("");
  const [summary, setSummary] = useState("");
  const [editing, setEditing] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const [deliverableOpen, setDeliverableOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState({
    title: mission.title,
    description: mission.description ?? "",
    objective: mission.objective ?? "",
    deliverable: mission.deliverable ?? "",
    priority: mission.priority as MissionPriority,
    dueAt: isoToLocalInput(mission.dueAt),
    progress: String(mission.progress),
  });
  const [assignments, setAssignments] = useState<MissionAssignmentInput[]>(
    mission.assignees.map((assignee) => ({ agentId: assignee.agentId, role: assignee.role })),
  );

  const closed = isTerminalMissionStatus(mission.status);
  const rule = transition ? missionTransitionRule(mission.status, transition) : null;
  const deletable = mission.status === "draft" || mission.status === "cancelled";

  const run = <T,>(
    fn: () => Promise<ActionResult<T>>,
    success: string,
    after?: (data: T) => void,
  ) => {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.(result.data);
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  };

  const submitTransition = () => {
    if (!transition || !rule) return;
    if (rule.requires === "note" && !note.trim())
      return setError("Une explication est obligatoire.");
    if (rule.requires === "summary" && !summary.trim())
      return setError("Décrivez le livrable remis.");
    run(
      () =>
        actions.changeStatus({
          to: transition,
          note: note.trim() || null,
          resultSummary: rule.requires === "summary" ? summary.trim() : null,
        }),
      `Statut : ${missionStatusMeta(transition).label}`,
      () => {
        setTransition(null);
        setNote("");
        setSummary("");
      },
    );
  };

  const saveEdit = () => {
    const dueAt = localInputToIso(draft.dueAt);
    run(
      () =>
        actions.update({
          title: draft.title,
          description: draft.description || null,
          objective: draft.objective || null,
          deliverable: draft.deliverable || null,
          priority: draft.priority,
          dueAt,
          progress: Math.min(99, Math.max(0, Number.parseInt(draft.progress, 10) || 0)),
        }),
      "Mission enregistrée",
      () => setEditing(false),
    );
  };

  const hasDeliverables =
    mission.deliverables.length > 0 ||
    Boolean(mission.resultSummary) ||
    mission.reports.length > 0 ||
    mission.files.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted">{mission.reference}</span>
            <MissionStatusBadge status={mission.status} />
            <MissionPriorityBadge priority={mission.priority} />
            {mission.dueAt ? (
              <Badge tone="neutral">Échéance : {formatDue(mission.dueAt, timeZone)}</Badge>
            ) : null}
          </div>
          <div className="mt-4">
            <Lifecycle status={mission.status} />
          </div>
          <div className="mt-4">
            <ProgressBar value={mission.progress} label="Avancement" showValue />
          </div>
          {canManage && ["pending", "in_progress", "blocked"].includes(mission.status) ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={pending}
                onClick={() =>
                  run(
                    actions.execute,
                    mission.status === "blocked"
                      ? "Relance IA transmise au DG IA"
                      : "Exécution IA transmise au DG IA",
                  )
                }
              >
                {mission.status === "blocked" ? "Relancer l'exécution IA" : "Lancer l'exécution IA"}
              </Button>
            </div>
          ) : null}
          {canManage && !closed ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {mission.allowedTransitions.map((to) => {
                const r = missionTransitionRule(mission.status, to);
                return (
                  <Button
                    key={to}
                    size="sm"
                    variant={
                      r.tone === "danger"
                        ? "danger"
                        : r.tone === "primary"
                          ? "primary"
                          : "secondary"
                    }
                    disabled={pending}
                    onClick={() => {
                      setError(null);
                      if (to === "awaiting_approval") setDeliverableOpen(true);
                      else if (r.requires === "none") {
                        run(
                          () => actions.changeStatus({ to }),
                          `Statut : ${missionStatusMeta(to).label}`,
                        );
                      } else setTransition(to);
                    }}
                  >
                    {r.action}
                  </Button>
                );
              })}
              <Button size="sm" variant="ghost" onClick={() => setEditing((value) => !value)}>
                {editing ? "Fermer l'édition" : "Modifier"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReassigning((value) => !value)}>
                Réassigner
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setTemplateName(mission.title);
                  setTemplateOpen(true);
                }}
              >
                Enregistrer comme modèle
              </Button>
            </div>
          ) : null}
          {canManage && deletable ? (
            <div className="mt-3">
              <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)}>
                Supprimer
              </Button>
            </div>
          ) : null}
        </CardBody>
      </Card>

      {editing ? (
        <Card>
          <CardHeader title="Modifier la mission" />
          <CardBody>
            <TextField
              label="Titre"
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
            <Textarea
              label="Description"
              rows={5}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
            <Textarea
              label="Objectif"
              rows={2}
              value={draft.objective}
              onChange={(event) => setDraft({ ...draft, objective: event.target.value })}
            />
            <Textarea
              label="Livrable attendu"
              rows={2}
              value={draft.deliverable}
              onChange={(event) => setDraft({ ...draft, deliverable: event.target.value })}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Select
                label="Priorité"
                value={draft.priority}
                onChange={(event) =>
                  setDraft({ ...draft, priority: event.target.value as MissionPriority })
                }
              >
                {MISSION_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {MISSION_PRIORITY_META[priority].label}
                  </option>
                ))}
              </Select>
              <TextField
                label="Échéance"
                type="datetime-local"
                value={draft.dueAt}
                onChange={(event) => setDraft({ ...draft, dueAt: event.target.value })}
              />
              <TextField
                label="Avancement (%)"
                type="number"
                min={0}
                max={99}
                value={draft.progress}
                onChange={(event) => setDraft({ ...draft, progress: event.target.value })}
              />
            </div>
            <div className="flex gap-2">
              <Button loading={pending} onClick={saveEdit}>
                Enregistrer
              </Button>
              <Button variant="ghost" onClick={() => setEditing(false)}>
                Annuler
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader title="Description" />
          <CardBody>
            <p className="whitespace-pre-wrap text-sm">
              {mission.description || "Aucune description."}
            </p>
            {mission.objective ? (
              <p className="text-sm">
                <strong>Objectif : </strong>
                {mission.objective}
              </p>
            ) : null}
            {mission.deliverable ? (
              <p className="text-sm">
                <strong>Livrable attendu : </strong>
                {mission.deliverable}
              </p>
            ) : null}
            <p className="text-xs text-muted">
              Créée {formatRelativeTime(mission.createdAt)}
              {mission.createdByName ? ` par ${mission.createdByName}` : ""}.
            </p>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Directeurs assignés" />
        <CardBody>
          {reassigning ? (
            <>
              <DirectorPicker
                agents={agents}
                value={assignments}
                onChange={(next) => setAssignments(normalizeAssignments(next))}
              />
              <div className="flex gap-2">
                <Button
                  loading={pending}
                  onClick={() =>
                    run(
                      () => actions.assign({ assignments }),
                      "Assignations mises à jour",
                      () => setReassigning(false),
                    )
                  }
                >
                  Enregistrer
                </Button>
                <Button variant="ghost" onClick={() => setReassigning(false)}>
                  Annuler
                </Button>
              </div>
            </>
          ) : mission.assignees.length === 0 ? (
            <p className="text-sm text-muted">Aucun directeur assigné.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {mission.assignees.map((assignee) => (
                <li key={assignee.agentId} className="flex flex-wrap items-center gap-2 text-sm">
                  <Link href={`/directors/${assignee.agentId}`} className="font-medium underline">
                    {assignee.displayName}
                  </Link>
                  <span className="text-muted">{assignee.title}</span>
                  <Badge tone={assignee.role === "lead" ? "brand" : "neutral"}>
                    {MISSION_ROLE_LABELS[assignee.role]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Livrables"
          description="Ce que les directeurs remettent au PDG pour validation."
          actions={
            canManage && mission.status === "in_progress" ? (
              <Button size="sm" onClick={() => setDeliverableOpen(true)}>
                Remettre un livrable
              </Button>
            ) : undefined
          }
        />
        <CardBody>
          {!hasDeliverables ? (
            <p className="text-sm text-muted">Aucun livrable remis pour l&apos;instant.</p>
          ) : null}
          {mission.deliverables.map((deliverable, index) => (
            <div key={deliverable.id} className="flex flex-col gap-2">
              <DeliverableView
                deliverable={deliverable}
                timeZone={timeZone}
                defaultOpen={index === 0 && deliverable.status === "submitted"}
              />
              {canManage &&
              deliverable.status === "submitted" &&
              mission.status === "awaiting_approval" ? (
                <ReviewControls
                  review={(input) => actions.reviewDeliverable(deliverable.id, input)}
                />
              ) : null}
            </div>
          ))}
          {mission.resultSummary ? (
            <p className="whitespace-pre-wrap text-sm">
              <strong>Résumé : </strong>
              {mission.resultSummary}
            </p>
          ) : null}
          {mission.reports.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {mission.reports.map((report) => (
                <li key={report.id}>
                  <strong>{report.title}</strong>
                  {report.summary ? <span className="text-muted"> — {report.summary}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {mission.files.length ? (
            <ul className="flex flex-col gap-1 text-sm">
              {mission.files.map((file) => (
                <li key={file.id}>
                  {file.name} <span className="text-muted">({formatSize(file.sizeBytes)})</span>
                </li>
              ))}
            </ul>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Échanges liés" />
        <CardBody>
          {mission.conversations.length === 0 ? (
            <p className="text-sm text-muted">Aucun échange lié à cette mission.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {mission.conversations.map((conversation) => (
                <li key={conversation.id}>
                  <Link href={`/communications/${conversation.id}`} className="underline">
                    {conversation.title ?? "Conversation sans titre"}
                  </Link>
                  {conversation.lastMessageAt ? (
                    <span className="text-muted">
                      {" "}
                      · {formatRelativeTime(conversation.lastMessageAt)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <DiscussionPanel
        comments={mission.comments}
        assignees={mission.assignees}
        canManage={canManage}
        timeZone={timeZone}
        actions={actions.discussion}
      />

      <Card>
        <CardHeader title="Historique" description="Chaque changement est journalisé." />
        <CardBody>
          <ol className="flex flex-col gap-3">
            {mission.events.map((event) => (
              <li key={event.id} className="border-l-2 border-border pl-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{EVENT_LABELS[event.type] ?? event.type}</span>
                  {event.fromStatus && event.toStatus ? (
                    <>
                      <MissionStatusBadge status={event.fromStatus} />
                      <span aria-hidden>→</span>
                      <MissionStatusBadge status={event.toStatus} />
                    </>
                  ) : null}
                </div>
                {event.note ? (
                  <p className="whitespace-pre-wrap">{frenchNote(event.note)}</p>
                ) : null}
                <p className="text-xs text-muted" title={formatFullDate(event.createdAt, timeZone)}>
                  {event.actorName ?? "Système"} · {formatRelativeTime(event.createdAt)}
                </p>
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>

      <Modal
        open={transition !== null}
        onClose={() => setTransition(null)}
        title={rule?.action ?? ""}
        {...(rule?.prompt ? { description: rule.prompt } : {})}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTransition(null)}>
              Annuler
            </Button>
            <Button
              variant={rule?.tone === "danger" ? "danger" : "primary"}
              loading={pending}
              onClick={submitTransition}
            >
              Confirmer
            </Button>
          </>
        }
      >
        {rule?.requires === "summary" ? (
          <Textarea
            label="Livrable remis"
            rows={4}
            maxLength={1000}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        ) : null}
        <Textarea
          label={rule?.requires === "note" ? "Explication" : "Note (facultative)"}
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </Modal>

      <SubmitDeliverableModal
        open={deliverableOpen}
        onClose={() => setDeliverableOpen(false)}
        assignees={mission.assignees}
        submit={actions.submitDeliverable}
        expected={mission.deliverable}
      />

      <Modal
        open={templateOpen}
        onClose={() => setTemplateOpen(false)}
        title="Enregistrer comme modèle"
        description="Le titre, la description, l'objectif, le livrable attendu, la priorité, le délai et les directeurs sont repris. Le modèle sera classé dans la direction du responsable."
        footer={
          <>
            <Button variant="ghost" onClick={() => setTemplateOpen(false)}>
              Annuler
            </Button>
            <Button
              loading={pending}
              disabled={!templateName.trim()}
              onClick={() =>
                run(
                  () => actions.saveAsTemplate({ name: templateName }),
                  "Modèle enregistré",
                  () => setTemplateOpen(false),
                )
              }
            >
              Enregistrer
            </Button>
          </>
        }
      >
        <TextField
          label="Nom du modèle"
          value={templateName}
          maxLength={200}
          onChange={(event) => setTemplateName(event.target.value)}
        />
        <p className="text-sm">
          <Link href="/missions/templates" className="underline">
            Voir le catalogue des modèles
          </Link>
        </p>
      </Modal>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Supprimer cette mission ?"
        description="La suppression est définitive."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              loading={pending}
              onClick={() =>
                run(actions.remove, "Mission supprimée", () => router.push("/missions"))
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
