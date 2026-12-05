"use client";

import {
  CONVERSATION_KIND_LABELS,
  type ChatMessage,
  type ConversationDetail,
  type ConversationSummary,
  type ConversationUpdate,
  type Participant,
} from "@primeo/shared";
import { Alert, Avatar, Badge, Button, Checkbox, Modal, Tabs, TextField } from "@primeo/ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { Composer, type Draft, type UploadAction } from "./composer";
import type { LiveState } from "./live-state";
import { ConsultNotes, LiveTurnCard, MessageBubble } from "./message-parts";
import { SynthesisPanel } from "./synthesis-panel";
import { useTurnRunner, type Streamer } from "./use-turn-runner";

export interface ConversationActions {
  load(id: string): Promise<ActionResult<ConversationDetail>>;
  update(id: string, change: ConversationUpdate): Promise<ActionResult<ConversationDetail>>;
  setParticipants(id: string, agentIds: string[]): Promise<ActionResult<ConversationSummary>>;
  upload: UploadAction;
}

/** Zone des réponses en direct : une colonne pour un directeur, une grille pour une salle. */
export function LiveArea({ live, grid }: { live: LiveState; grid: boolean }) {
  const nameOf = (id: string | null) =>
    live.agents.find((agent) => agent.id === id)?.name ??
    (id ? (live.turns[id]?.agentName ?? "Un directeur") : "un directeur");
  return (
    <div className="flex flex-col gap-3" aria-live="polite" data-testid="live-area">
      <ol className={grid ? "grid gap-3 md:grid-cols-2" : "flex flex-col gap-3"}>
        {live.order.map((agentId) => (
          <LiveTurnCard key={agentId} turn={live.turns[agentId]!} />
        ))}
      </ol>
      <ConsultNotes consults={live.consults} nameOf={nameOf} />
      {live.order.length === 0 && !live.error ? (
        <p className="text-sm text-muted" role="status">
          Les directeurs prennent connaissance de votre message…
        </p>
      ) : null}
    </div>
  );
}

function ParticipantsEditor({
  open,
  onClose,
  directors,
  current,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  directors: Participant[];
  current: string[];
  onSave: (ids: string[]) => Promise<string | null>;
}) {
  const [selected, setSelected] = useState<string[]>(current);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const toggle = (id: string) =>
    setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  async function save() {
    setSaving(true);
    const failure = await onSave(selected);
    setSaving(false);
    if (failure) setError(failure);
    else onClose();
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Participants"
      description="De 2 à 12 directeurs. Ceux qui sortent gardent leurs messages dans l'historique."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button onClick={save} loading={saving} disabled={selected.length < 2}>
            Enregistrer
          </Button>
        </>
      }
    >
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="flex flex-col gap-2">
        {directors.map((director) => (
          <li key={director.agentId}>
            <Checkbox
              label={director.displayName}
              description={director.title}
              checked={selected.includes(director.agentId)}
              onChange={() => toggle(director.agentId)}
            />
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/**
 * Conversation avec un directeur ou une salle (groupe, réunion, mission multi-directeurs).
 * Historique persistant, réponses en streaming, métadonnées, pièces jointes, titre, archivage.
 * `detail` est nul pour une nouvelle conversation directe : elle naît au premier message.
 */
export function ConversationView({
  detail,
  newAgent,
  canInvoke,
  directors,
  actions,
  onCreated,
  streamer,
}: {
  detail: ConversationDetail | null;
  newAgent?: Participant | undefined;
  canInvoke: boolean;
  directors: Participant[];
  actions: ConversationActions;
  /** Appelé quand une conversation directe vient d'être créée : l'URL passe à son identifiant. */
  onCreated?: (conversationId: string) => void;
  streamer?: Streamer | undefined;
}) {
  const [current, setCurrent] = useState<ConversationDetail | null>(detail);
  const [pendingUser, setPendingUser] = useState<ChatMessage | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");
  const [editingMembers, setEditingMembers] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const runner = useTurnRunner(streamer);
  const bottom = useRef<HTMLDivElement>(null);

  const conversation = current?.conversation ?? null;
  const kind = conversation?.kind ?? "direct";
  const room = kind !== "direct";
  const archived = conversation?.status === "archived";
  const participants = conversation?.participants ?? (newAgent ? [newAgent] : []);
  const activeParticipants = participants.filter((p) => p.active);
  const messages = current?.messages ?? [];

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, runner.live, pendingUser]);

  async function reload(id: string) {
    const result = await actions.load(id);
    if (result.ok) setCurrent(result.data);
    else setNotice(result.message);
    setPendingUser(null);
  }

  /** Termine un tour : recharge l'historique enregistré ; une conversation neuve change d'URL. */
  async function settle(state: LiveState, created: boolean) {
    const id = state.conversationId ?? conversation?.id ?? null;
    if (id) await reload(id);
    else setPendingUser(null);
    if (created && id) onCreated?.(id);
  }

  function send(draft: Draft) {
    setNotice(null);
    setPendingUser({
      id: "pending",
      senderType: "user",
      senderAgentId: null,
      senderName: null,
      content: draft.text,
      createdAt: new Date().toISOString(),
      replyToId: null,
      attachments: [],
      model: null,
      inputTokens: null,
      outputTokens: null,
      durationMs: null,
      toolCalls: [],
      kind: null,
    });
    if (!room) {
      const agentId = activeParticipants[0]?.agentId;
      if (!agentId) return;
      void runner.run(
        `agents/${agentId}`,
        {
          message: draft.text,
          ...(conversation ? { conversationId: conversation.id } : {}),
          ...(draft.attachmentIds.length > 0 ? { attachmentIds: draft.attachmentIds } : {}),
        },
        (state) => settle(state, !conversation),
      );
      return;
    }
    void runner.run(
      `conversations/${conversation!.id}/messages`,
      {
        message: draft.text,
        ...(draft.attachmentIds.length > 0 ? { attachmentIds: draft.attachmentIds } : {}),
        ...(draft.mentions.length > 0 ? { mentions: draft.mentions } : {}),
      },
      (state) => settle(state, false),
    );
  }

  /** Synthèse ou livrable : un directeur pilote rédige à partir de la discussion. */
  function lead(
    action: "consolidate" | "deliverable",
    input: { agentId?: string; instruction?: string },
  ) {
    if (!conversation) return;
    setNotice(null);
    void runner.run(`conversations/${conversation.id}/${action}`, input, (state) =>
      settle(state, false),
    );
  }

  async function rename(event: FormEvent) {
    event.preventDefault();
    if (!conversation || !title.trim()) return;
    const result = await actions.update(conversation.id, { title: title.trim() });
    if (result.ok) {
      setCurrent((existing) =>
        existing ? { ...existing, conversation: result.data.conversation } : existing,
      );
      setRenaming(false);
    } else setNotice(result.message);
  }

  async function setArchived(next: boolean) {
    if (!conversation) return;
    const result = await actions.update(conversation.id, { status: next ? "archived" : "open" });
    if (result.ok) setCurrent(result.data);
    else setNotice(result.message);
  }

  async function saveParticipants(ids: string[]): Promise<string | null> {
    if (!conversation) return "Conversation introuvable.";
    const result = await actions.setParticipants(conversation.id, ids);
    if (!result.ok) return result.message;
    await reload(conversation.id);
    return null;
  }

  const disabled = !canInvoke || archived || (!room && activeParticipants.length === 0);
  const headline =
    conversation?.title ??
    (newAgent ? `Nouvelle conversation avec ${newAgent.displayName}` : "Conversation");
  const live = runner.live;

  const discussion = (
    <>
      <ol aria-label="Conversation" className="flex flex-col gap-4">
        {messages.length === 0 && !pendingUser && !live ? (
          <li className="text-sm text-muted">
            {room
              ? "Adressez-vous à la salle : les directeurs répondent chacun selon leur périmètre."
              : `Posez une question ou confiez une demande à ${newAgent?.displayName ?? participants[0]?.displayName ?? "ce directeur"}.`}
          </li>
        ) : null}
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} />
        ))}
        {pendingUser ? <MessageBubble message={pendingUser} /> : null}
      </ol>
      {live ? <LiveArea live={live} grid={kind === "mission"} /> : null}
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {renaming ? (
            <form onSubmit={rename} className="flex items-end gap-2">
              <TextField
                label="Titre"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
              />
              <Button type="submit" size="sm" disabled={!title.trim()}>
                Enregistrer
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(false)}>
                Annuler
              </Button>
            </form>
          ) : (
            <h2 className="truncate text-lg font-semibold text-ink">{headline}</h2>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            <Badge tone={room ? "brand" : "neutral"}>{CONVERSATION_KIND_LABELS[kind]}</Badge>
            {current?.missionReference ? (
              <Badge tone="accent">{current.missionReference}</Badge>
            ) : null}
            {conversation?.titleSource === "generated" ? <span>Titre automatique</span> : null}
            {archived ? <Badge tone="warning">Archivée</Badge> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ul className="flex -space-x-2" aria-label="Participants">
            {participants.map((p) => (
              <li key={p.agentId} title={`${p.displayName} — ${p.title}`}>
                <Avatar name={p.displayName} size="sm" decorative={false} />
              </li>
            ))}
          </ul>
          {conversation && canInvoke ? (
            <>
              {room && !archived ? (
                <Button size="sm" variant="secondary" onClick={() => setEditingMembers(true)}>
                  Participants
                </Button>
              ) : null}
              {!archived ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setTitle(conversation.title ?? "");
                    setRenaming(true);
                  }}
                >
                  Renommer
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={() => void setArchived(!archived)}>
                {archived ? "Désarchiver" : "Archiver"}
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {!canInvoke ? (
        <Alert tone="info">Vous pouvez consulter cette conversation, mais pas y participer.</Alert>
      ) : null}
      {archived ? (
        <Alert tone="warning">
          Cette conversation est archivée : désarchivez-la pour la poursuivre.
        </Alert>
      ) : null}
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
      {runner.error ? <Alert tone="danger">{runner.error}</Alert> : null}

      <div className="flex max-h-[60vh] min-h-64 flex-col gap-4 overflow-y-auto rounded-lg border border-line bg-surface-muted p-4">
        {kind === "mission" && conversation ? (
          <Tabs
            label="Vue de la mission"
            defaultValue="discussion"
            items={[
              {
                id: "discussion",
                label: "Discussion",
                content: <div className="flex flex-col gap-4 pt-4">{discussion}</div>,
              },
              {
                id: "synthese",
                label: "Synthèse",
                content: (
                  <SynthesisPanel
                    messages={messages}
                    participants={activeParticipants}
                    busy={runner.busy}
                    disabled={disabled}
                    onConsolidate={(input) => lead("consolidate", input)}
                    onDeliverable={(input) => lead("deliverable", input)}
                  />
                ),
              },
            ]}
          />
        ) : (
          discussion
        )}
        <div ref={bottom} />
      </div>

      <Composer
        busy={runner.busy}
        disabled={disabled}
        placeholder={
          room
            ? "Écrivez à la salle… (@ pour citer un directeur)"
            : `Écrivez à ${participants[0]?.displayName ?? "votre directeur"}…`
        }
        upload={actions.upload}
        onSend={send}
        onStop={runner.stop}
        mentionable={kind === "mission" ? [] : room ? activeParticipants : []}
      />

      {room && conversation ? (
        <ParticipantsEditor
          key={String(editingMembers)}
          open={editingMembers}
          onClose={() => setEditingMembers(false)}
          directors={directors}
          current={activeParticipants.map((p) => p.agentId)}
          onSave={saveParticipants}
        />
      ) : null}
    </div>
  );
}
