"use client";

import {
  AGENDA_STATUS_LABELS,
  MEETING_ACTION_STATUS_LABELS,
  MEETING_STATUS_LABELS,
  type Meeting,
  type MeetingCreate,
  type MeetingList,
  type MeetingTranscript,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Select,
  StatCard,
  Textarea,
  TextField,
  useToast,
} from "@primeo/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { dateTime } from "./common";

type Done = ActionResult<{ ok: true }>;
export interface MeetingActions {
  create: (body: MeetingCreate) => Promise<ActionResult<{ id: string }>>;
  get: (id: string) => Promise<ActionResult<Meeting>>;
  transcript: (id: string) => Promise<ActionResult<MeetingTranscript>>;
  start: (id: string) => Promise<Done>;
  round: (id: string, body: Record<string, unknown>) => Promise<Done>;
  close: (id: string) => Promise<Done>;
  cancel: (id: string, reason: string) => Promise<Done>;
  setItemStatus: (
    meetingId: string,
    itemId: string,
    status: string,
    outcome?: string,
  ) => Promise<Done>;
  addAction: (meetingId: string, body: Record<string, unknown>) => Promise<Done>;
  setActionStatus: (id: string, status: string) => Promise<Done>;
  actionToMission: (id: string) => Promise<ActionResult<{ missionId: string }>>;
}

const statusTone = (status: Meeting["status"]) =>
  status === "in_progress"
    ? "brand"
    : status === "completed"
      ? "success"
      : status === "cancelled"
        ? "neutral"
        : "warning";

// ---------------------------------------------------------------- Liste + convocation
export function MeetingsList({
  list,
  directors,
  canManage,
  actions,
}: {
  list: MeetingList;
  directors: Array<{ id: string; name: string; department: string }>;
  canManage: boolean;
  actions: MeetingActions;
}) {
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Planifiées" value={list.counts.planned} />
        <StatCard label="En cours" value={list.counts.inProgress} />
        <StatCard label="Terminées" value={list.counts.completed} />
        <StatCard label="Actions ouvertes" value={list.counts.openActions} />
      </div>
      {canManage ? (
        <div>
          <Button onClick={() => setCreating(!creating)}>
            {creating ? "Fermer" : "Convoquer une réunion"}
          </Button>
        </div>
      ) : null}
      {creating ? <MeetingForm directors={directors} actions={actions} /> : null}
      {list.items.length === 0 ? (
        <EmptyState
          icon="communications"
          title="Aucune réunion"
          description="Convoquez vos directeurs autour d'un ordre du jour : ils s'expriment point par point et un compte-rendu avec actions est rédigé."
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {list.items.map((m) => (
            <li key={m.id}>
              <Link
                href={`/meetings/${m.id}`}
                className="block rounded-lg border border-line bg-surface p-4 shadow-sm hover:border-line-strong"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={statusTone(m.status)} dot>
                    {MEETING_STATUS_LABELS[m.status]}
                  </Badge>
                  {m.busy ? <Badge tone="brand">Travail en cours…</Badge> : null}
                  {m.openActions > 0 ? (
                    <Badge tone="warning">{m.openActions} action(s) ouverte(s)</Badge>
                  ) : null}
                </span>
                <span className="mt-1 block text-base font-semibold text-ink">{m.title}</span>
                <span className="block text-xs text-subtle">
                  {m.reference} · {m.participants} directeurs · {m.agendaItems} points ·{" "}
                  {dateTime(m.startedAt ?? m.scheduledAt)}
                </span>
                {m.summary ? (
                  <span className="mt-1 block text-sm text-muted">{m.summary}</span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MeetingForm({
  directors,
  actions,
}: {
  directors: Array<{ id: string; name: string; department: string }>;
  actions: MeetingActions;
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [agenda, setAgenda] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const lines = agenda
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const valid = title.trim().length >= 3 && selected.length >= 2 && lines.length >= 1;
  return (
    <Card>
      <CardBody>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            startTransition(async () => {
              const result = await actions.create({
                title,
                agentIds: selected,
                agenda: lines.map((line) => ({ title: line })),
                ...(objective.trim() ? { objective } : {}),
              });
              if (result.ok) router.push(`/meetings/${result.data.id}`);
              else setError(result.message);
            });
          }}
        >
          <TextField
            label="Titre de la réunion"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            maxLength={200}
          />
          <Textarea
            label="Objectif"
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            rows={2}
            maxLength={2000}
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-ink">
              Directeurs convoqués (2 minimum)
            </legend>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {directors.map((d) => (
                <label key={d.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(d.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, d.id]
                          : selected.filter((id) => id !== d.id),
                      )
                    }
                  />
                  {d.name} <span className="text-xs text-subtle">— {d.department}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Textarea
            label="Ordre du jour (un point par ligne)"
            value={agenda}
            onChange={(e) => setAgenda(e.target.value)}
            rows={4}
            hint={`${lines.length} point(s)`}
          />
          {error ? (
            <Alert tone="danger" title="Convocation impossible">
              {error}
            </Alert>
          ) : null}
          <div>
            <Button type="submit" disabled={pending || !valid}>
              Créer la réunion
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

// ---------------------------------------------------------------- Détail d'une réunion
export function MeetingRoom({
  initial,
  initialTranscript,
  directors,
  canManage,
  actions,
}: {
  initial: Meeting;
  initialTranscript: MeetingTranscript | null;
  directors: Array<{ id: string; name: string; department: string }>;
  canManage: boolean;
  actions: MeetingActions;
}) {
  const { toast } = useToast();
  const [meeting, setMeeting] = useState(initial);
  const [transcript, setTranscript] = useState(initialTranscript);
  const [instruction, setInstruction] = useState("");
  const [agendaItemId, setAgendaItemId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const refresh = async () => {
    const [m, t] = await Promise.all([actions.get(meeting.id), actions.transcript(meeting.id)]);
    if (m.ok) setMeeting(m.data);
    if (t.ok) setTranscript(t.data);
  };
  // Pendant qu'un tour de parole ou le compte-rendu est en cours de rédaction, on suit l'avancement.
  useEffect(() => {
    if (!meeting.busy) return;
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.busy, meeting.id]);

  const run = (task: () => Promise<Done>, success: string, after?: () => void) =>
    startTransition(async () => {
      setError(null);
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.();
        await refresh();
      } else setError(result.message);
    });

  const live = meeting.status === "in_progress";
  const planned = meeting.status === "planned";
  const done = meeting.status === "completed" || meeting.status === "cancelled";
  const canRound =
    canManage && live && !meeting.busy && (instruction.trim().length >= 2 || agendaItemId !== "");

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardBody>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(meeting.status)} dot>
              {MEETING_STATUS_LABELS[meeting.status]}
            </Badge>
            {meeting.busy ? <Badge tone="brand">Les directeurs travaillent…</Badge> : null}
            <span className="text-xs text-subtle">
              {meeting.reference} · {meeting.roundsCount} tour(s) ·{" "}
              {dateTime(meeting.startedAt ?? meeting.scheduledAt)}
            </span>
          </div>
          {meeting.objective ? (
            <p className="mt-2 text-sm text-muted">{meeting.objective}</p>
          ) : null}
          <p className="mt-2 text-sm text-ink">
            <span className="text-subtle">Participants : </span>
            {meeting.participants.map((p) => p.name).join(", ")}
          </p>
          {meeting.cancelReason ? (
            <p className="mt-2 text-sm text-muted">
              Motif d&apos;annulation : {meeting.cancelReason}
            </p>
          ) : null}
          {error ? (
            <div className="mt-3">
              <Alert tone="danger" title="Action impossible">
                {error}
              </Alert>
            </div>
          ) : null}
          {meeting.lastError ? (
            <div className="mt-3">
              <Alert tone="warning" title="Dernier traitement en échec">
                {meeting.lastError}
              </Alert>
            </div>
          ) : null}
          {canManage && (planned || live) ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {planned ? (
                <Button
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => actions.start(meeting.id),
                      "Réunion ouverte : les directeurs vont s'exprimer",
                    )
                  }
                >
                  Ouvrir la réunion
                </Button>
              ) : null}
              {live ? (
                <Button
                  variant="secondary"
                  disabled={pending || meeting.busy}
                  onClick={() =>
                    run(() => actions.close(meeting.id), "Rédaction du compte-rendu lancée")
                  }
                >
                  Clore et rédiger le compte-rendu
                </Button>
              ) : null}
              <Button
                variant="ghost"
                disabled={pending || meeting.busy}
                onClick={() => {
                  const reason = window.prompt("Motif d'annulation ?");
                  if (reason && reason.trim().length >= 3)
                    run(() => actions.cancel(meeting.id, reason.trim()), "Réunion annulée");
                }}
              >
                Annuler
              </Button>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Ordre du jour</h3>
          <ol className="mt-3 flex flex-col divide-y divide-line">
            {meeting.agenda.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">
                    {item.position}. {item.title}{" "}
                    <Badge
                      tone={
                        item.status === "discussed"
                          ? "success"
                          : item.status === "discussing"
                            ? "brand"
                            : "neutral"
                      }
                    >
                      {AGENDA_STATUS_LABELS[item.status]}
                    </Badge>
                  </p>
                  {item.description ? (
                    <p className="text-xs text-muted">{item.description}</p>
                  ) : null}
                  {item.outcome ? <p className="mt-1 text-sm text-ink">→ {item.outcome}</p> : null}
                </div>
                {canManage && live && item.status !== "discussed" && item.status !== "skipped" ? (
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => actions.setItemStatus(meeting.id, item.id, "discussed"),
                          "Point traité",
                        )
                      }
                    >
                      Traité
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () => actions.setItemStatus(meeting.id, item.id, "skipped"),
                          "Point écarté",
                        )
                      }
                    >
                      Écarter
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>

      {canManage && live ? (
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-ink">Animer un tour de parole</h3>
            <p className="mt-1 text-sm text-muted">
              Chaque directeur répond à tour de rôle, en tenant compte de ce qui a déjà été dit.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              <Select
                label="Point de l'ordre du jour"
                value={agendaItemId}
                onChange={(e) => setAgendaItemId(e.target.value)}
              >
                <option value="">Consigne libre</option>
                {meeting.agenda.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.position}. {i.title}
                  </option>
                ))}
              </Select>
              <Textarea
                label="Consigne (optionnelle si un point est choisi)"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                rows={2}
                maxLength={2000}
              />
              <div>
                <Button
                  disabled={pending || !canRound}
                  onClick={() =>
                    run(
                      () =>
                        actions.round(meeting.id, {
                          ...(agendaItemId ? { agendaItemId } : {}),
                          ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
                        }),
                      "Tour de parole lancé",
                      () => setInstruction(""),
                    )
                  }
                >
                  Lancer le tour de parole
                </Button>
              </div>
            </div>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Contributions</h3>
          {transcript && transcript.messages.length > 0 ? (
            <ul className="mt-3 flex max-h-[28rem] flex-col gap-3 overflow-auto">
              {transcript.messages.map((m, i) => (
                <li key={`${m.at}-${i}`} className="rounded-md bg-surface-muted p-3">
                  <p className="text-xs text-subtle">
                    {m.sender} · {dateTime(m.at)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{m.content}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">Aucune contribution pour l&apos;instant.</p>
          )}
        </CardBody>
      </Card>

      {meeting.minutes || meeting.status === "closing" ? (
        <Card>
          <CardBody>
            <h3 className="text-base font-semibold text-ink">Compte-rendu</h3>
            {meeting.status === "closing" && !meeting.minutes ? (
              <p className="mt-2 text-sm text-muted">Rédaction en cours…</p>
            ) : null}
            {meeting.summary ? (
              <p className="mt-2 text-sm font-medium text-ink">{meeting.summary}</p>
            ) : null}
            {meeting.decisions.length > 0 ? (
              <>
                <h4 className="mt-3 text-sm font-semibold text-ink">Décisions</h4>
                <ul className="mt-1 list-disc pl-5 text-sm text-ink">
                  {meeting.decisions.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {meeting.minutes ? (
              <pre className="mt-3 max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-md bg-surface-muted p-4 font-sans text-sm text-ink">
                {meeting.minutes}
              </pre>
            ) : null}
            {meeting.reportId ? (
              <p className="mt-2 text-xs text-subtle">
                Publié aussi dans le{" "}
                <Link className="underline" href="/reports">
                  centre de rapports
                </Link>
                .
              </p>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      <ActionsPanel
        meeting={meeting}
        directors={directors}
        canManage={canManage}
        done={done}
        actions={actions}
        onChanged={refresh}
      />
    </div>
  );
}

function ActionsPanel({
  meeting,
  directors,
  canManage,
  done,
  actions,
  onChanged,
}: {
  meeting: Meeting;
  directors: Array<{ id: string; name: string; department: string }>;
  canManage: boolean;
  done: boolean;
  actions: MeetingActions;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (task: () => Promise<Done>, success: string, after?: () => void) =>
    startTransition(async () => {
      setError(null);
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        after?.();
        await onChanged();
      } else setError(result.message);
    });
  return (
    <Card>
      <CardBody>
        <h3 className="text-base font-semibold text-ink">Actions à suivre</h3>
        {error ? (
          <div className="mt-2">
            <Alert tone="danger" title="Action impossible">
              {error}
            </Alert>
          </div>
        ) : null}
        {meeting.actions.length === 0 ? (
          <p className="mt-2 text-sm text-muted">
            Aucune action pour l&apos;instant.
            {!done
              ? " Elles sont proposées dans le compte-rendu ; vous pouvez aussi en ajouter."
              : ""}
          </p>
        ) : (
          <ul className="mt-3 flex flex-col divide-y divide-line">
            {meeting.actions.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">
                    {a.title}{" "}
                    <Badge
                      tone={
                        a.status === "open"
                          ? "warning"
                          : a.status === "done" || a.status === "converted"
                            ? "success"
                            : "neutral"
                      }
                    >
                      {MEETING_ACTION_STATUS_LABELS[a.status]}
                    </Badge>
                  </p>
                  <p className="text-xs text-subtle">
                    {a.ownerName ? `Responsable : ${a.ownerName}` : "Sans responsable"}
                    {a.dueOn ? ` · pour le ${new Date(a.dueOn).toLocaleDateString("fr-FR")}` : ""}
                    {a.missionReference ? (
                      <>
                        {" "}
                        · mission{" "}
                        <Link className="underline" href={`/missions/${a.missionReference}`}>
                          {a.missionReference}
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>
                {canManage && a.status === "open" ? (
                  <span className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={pending}
                      onClick={() =>
                        run(() => actions.setActionStatus(a.id, "done"), "Action faite")
                      }
                    >
                      Fait
                    </Button>
                    <Button
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        run(async () => {
                          const r = await actions.actionToMission(a.id);
                          return r.ok ? { ok: true as const, data: { ok: true as const } } : r;
                        }, "Mission créée")
                      }
                    >
                      Créer une mission
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() =>
                        run(() => actions.setActionStatus(a.id, "cancelled"), "Action annulée")
                      }
                    >
                      Annuler
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canManage && meeting.status !== "cancelled" ? (
          <form
            className="mt-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  actions.addAction(meeting.id, {
                    title: title.trim(),
                    ...(owner ? { ownerAgentId: owner } : {}),
                    ...(dueOn ? { dueOn } : {}),
                  }),
                "Action ajoutée",
                () => {
                  setTitle("");
                  setOwner("");
                  setDueOn("");
                },
              );
            }}
          >
            <div className="sm:col-span-2">
              <TextField
                label="Nouvelle action"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={300}
              />
            </div>
            <Select label="Responsable" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">—</option>
              {meeting.participants.map((p) => (
                <option key={p.agentId} value={p.agentId}>
                  {p.name}
                </option>
              ))}
              {directors
                .filter((d) => !meeting.participants.some((p) => p.agentId === d.id))
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </Select>
            <TextField
              label="Échéance"
              type="date"
              value={dueOn}
              onChange={(e) => setDueOn(e.target.value)}
            />
            <div>
              <Button type="submit" size="sm" disabled={pending || title.trim().length < 3}>
                Ajouter
              </Button>
            </div>
          </form>
        ) : null}
      </CardBody>
    </Card>
  );
}
