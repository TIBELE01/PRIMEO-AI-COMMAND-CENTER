"use client";

import type { ConversationSummary, Participant, RoomCreate } from "@primeo/shared";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Select,
  TextField,
  Textarea,
} from "@primeo/ui";
import { useState, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { LiveArea } from "./conversation-view";
import { useTurnRunner, type Streamer } from "./use-turn-runner";

type Mode = "direct" | "group" | "meeting" | "mission";

const MODES: { value: Mode; label: string; help: string }[] = [
  { value: "direct", label: "Directeur", help: "Un échange en tête-à-tête avec un directeur." },
  {
    value: "group",
    label: "Conversation de groupe",
    help: "Plusieurs directeurs discutent avec vous ; chacun intervient quand c'est pertinent.",
  },
  {
    value: "meeting",
    label: "Réunion de direction",
    help: "Tour de parole structuré : chaque directeur parle à son tour ou passe.",
  },
  {
    value: "mission",
    label: "Mission multi-directeurs",
    help: "La même demande à plusieurs directeurs, qui répondent en parallèle selon leur périmètre.",
  },
];

/**
 * Nouvelle conversation : un directeur, un groupe, une réunion ou une mission multi-directeurs
 * (la demande part immédiatement et les réponses arrivent en direct).
 */
export function NewConversation({
  directors,
  canInvoke,
  createRoom,
  onOpen,
  onDirect,
  streamer,
}: {
  directors: Participant[];
  canInvoke: boolean;
  createRoom: (input: RoomCreate) => Promise<ActionResult<ConversationSummary>>;
  onOpen: (conversationId: string) => void;
  onDirect: (agentId: string) => void;
  streamer?: Streamer | undefined;
}) {
  const [mode, setMode] = useState<Mode>("direct");
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [lead, setLead] = useState("");
  const [priority, setPriority] = useState<"low" | "normal" | "high" | "critical">("normal");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const runner = useTurnRunner(streamer);

  const single = mode === "direct";
  const toggle = (id: string) =>
    setSelected((list) =>
      single ? [id] : list.includes(id) ? list.filter((x) => x !== id) : [...list, id],
    );
  const enough = single ? selected.length === 1 : selected.length >= 2;
  const leadId = selected.includes(lead) ? lead : (selected[0] ?? "");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!enough)
      return setError(single ? "Choisissez un directeur." : "Choisissez au moins deux directeurs.");
    if (single) return onDirect(selected[0]!);
    if (mode === "mission") {
      if (!message.trim()) return setError("Décrivez la demande à adresser aux directeurs.");
      return void runner.run(
        "missions",
        {
          message: message.trim(),
          agentIds: selected,
          leadAgentId: leadId,
          priority,
          ...(title.trim() ? { title: title.trim() } : {}),
        },
        (state) => {
          if (state.conversationId) setOpenedId(state.conversationId);
        },
      );
    }
    setSaving(true);
    const result = await createRoom({
      kind: mode,
      agentIds: selected,
      ...(title.trim() ? { title: title.trim() } : {}),
    });
    setSaving(false);
    if (result.ok) onOpen(result.data.id);
    else setError(result.message);
  }

  const help = MODES.find((m) => m.value === mode)!.help;
  const launched = runner.live !== null || openedId !== null;
  return (
    <Card>
      <CardHeader title="Nouvelle conversation" description={help} />
      <CardBody>
        {!canInvoke ? (
          <Alert tone="info">
            Vous n&apos;avez pas le droit de lancer une conversation avec les agents.
          </Alert>
        ) : null}
        <form onSubmit={submit} className="grid grid-cols-1 gap-4" noValidate>
          <Select
            label="Type"
            value={mode}
            disabled={launched}
            onChange={(e) => {
              setMode(e.target.value as Mode);
              setSelected((list) => (e.target.value === "direct" ? list.slice(0, 1) : list));
            }}
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>

          <fieldset className="grid grid-cols-1 gap-2" disabled={launched}>
            <legend className="mb-1 text-sm font-medium text-ink">
              {single ? "Directeur" : "Directeurs (2 à 12)"}
            </legend>
            <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {directors.map((director) => (
                <li key={director.agentId}>
                  <Checkbox
                    label={director.displayName}
                    description={[director.title, director.departmentName]
                      .filter(Boolean)
                      .join(" · ")}
                    checked={selected.includes(director.agentId)}
                    onChange={() => toggle(director.agentId)}
                  />
                </li>
              ))}
            </ul>
          </fieldset>

          {!single ? (
            <TextField
              label="Titre (facultatif)"
              hint="Sans titre, un titre est proposé automatiquement après le premier échange."
              value={title}
              disabled={launched}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
            />
          ) : null}

          {mode === "mission" ? (
            <>
              <Textarea
                label="Demande adressée aux directeurs"
                rows={4}
                value={message}
                disabled={launched}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={20000}
              />
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <Select
                  label="Directeur pilote"
                  hint="Il consolide les réponses et rédige le livrable."
                  value={leadId}
                  disabled={launched}
                  onChange={(e) => setLead(e.target.value)}
                >
                  {directors
                    .filter((d) => selected.includes(d.agentId))
                    .map((d) => (
                      <option key={d.agentId} value={d.agentId}>
                        {d.displayName}
                      </option>
                    ))}
                </Select>
                <Select
                  label="Priorité"
                  value={priority}
                  disabled={launched}
                  onChange={(e) => setPriority(e.target.value as typeof priority)}
                >
                  <option value="low">Basse</option>
                  <option value="normal">Normale</option>
                  <option value="high">Haute</option>
                  <option value="critical">Critique</option>
                </Select>
              </div>
            </>
          ) : null}

          {error ? <Alert tone="danger">{error}</Alert> : null}
          {runner.error ? <Alert tone="danger">{runner.error}</Alert> : null}

          {!launched ? (
            <div>
              <Button type="submit" loading={saving} disabled={!canInvoke}>
                {single
                  ? "Ouvrir la conversation"
                  : mode === "mission"
                    ? "Lancer la mission"
                    : "Créer la conversation"}
              </Button>
            </div>
          ) : null}
        </form>

        {runner.live ? <LiveArea live={runner.live} grid /> : null}
        {openedId ? (
          <div className="flex items-center gap-3">
            <Alert tone="success">La mission est lancée : les réponses sont enregistrées.</Alert>
            <Button onClick={() => onOpen(openedId)}>Ouvrir la mission</Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
