"use client";

import type { ChatMessage, Participant } from "@primeo/shared";
import { Alert, Avatar, Badge, Button, Select, Textarea } from "@primeo/ui";
import { useState } from "react";
import { MessageBubble, ReplyMeta, ToolBadges } from "./message-parts";

/**
 * Réponses du tour le plus récent du PDG : la dernière réponse ordinaire de chaque directeur
 * après son dernier message (les consultations, synthèses et livrables sont écartés).
 */
export function latestResponses(messages: ChatMessage[]): {
  request: ChatMessage | null;
  replies: ChatMessage[];
} {
  let requestIndex = -1;
  messages.forEach((message, index) => {
    if (message.senderType === "user") requestIndex = index;
  });
  if (requestIndex < 0) return { request: null, replies: [] };
  const byAgent = new Map<string, ChatMessage>();
  for (const message of messages.slice(requestIndex + 1)) {
    if (message.senderType === "agent" && message.senderAgentId && message.kind === null) {
      byAgent.set(message.senderAgentId, message);
    }
  }
  return { request: messages[requestIndex]!, replies: [...byAgent.values()] };
}

/**
 * Vue de synthèse d'une mission multi-directeurs : la demande, les réponses côte à côte pour les
 * comparer, la synthèse consolidée et le livrable commun. La conversation se poursuit avec tous
 * les directeurs depuis la zone de saisie.
 */
export function SynthesisPanel({
  messages,
  participants,
  busy,
  disabled,
  onConsolidate,
  onDeliverable,
}: {
  messages: ChatMessage[];
  participants: Participant[];
  busy: boolean;
  disabled: boolean;
  onConsolidate: (input: { agentId?: string; instruction?: string }) => void;
  onDeliverable: (input: { agentId?: string; instruction?: string }) => void;
}) {
  const [leadId, setLeadId] = useState("");
  const [instruction, setInstruction] = useState("");
  const { request, replies } = latestResponses(messages);
  const syntheses = messages.filter((m) => m.kind === "synthesis");
  const deliverables = messages.filter((m) => m.kind === "deliverable");
  const consultations = messages.filter(
    (m) => m.kind === "consultation" || m.kind === "consultation_reply",
  );
  const input = () => ({
    ...(leadId ? { agentId: leadId } : {}),
    ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
  });

  if (!request) {
    return (
      <p className="pt-4 text-sm text-muted">
        La synthèse apparaît après la première demande adressée aux directeurs.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5 pt-4" data-testid="synthesis">
      <section aria-label="Demande du PDG">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Votre demande</h3>
        <p className="mt-1 whitespace-pre-wrap rounded-lg bg-brand-soft px-3 py-2 text-sm text-ink">
          {request.content}
        </p>
      </section>

      <section aria-label="Réponses des directeurs">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Réponses ({replies.length} sur {participants.length})
        </h3>
        {replies.length === 0 ? (
          <p className="mt-1 text-sm text-muted">Aucun directeur n&apos;a encore répondu.</p>
        ) : (
          <ul className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
            {replies.map((reply) => (
              <li
                key={reply.id}
                className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink"
              >
                <p className="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
                  <Avatar name={reply.senderName ?? "Agent"} size="sm" />
                  {reply.senderName}
                </p>
                <p className="whitespace-pre-wrap">{reply.content}</p>
                <ToolBadges tools={reply.toolCalls} />
                <ReplyMeta
                  model={reply.model}
                  inputTokens={reply.inputTokens}
                  outputTokens={reply.outputTokens}
                  durationMs={reply.durationMs}
                />
              </li>
            ))}
          </ul>
        )}
        {participants.length > replies.length ? (
          <p className="mt-2 text-xs text-muted">
            Sans réponse :{" "}
            {participants
              .filter((p) => !replies.some((r) => r.senderAgentId === p.agentId))
              .map((p) => p.displayName)
              .join(", ")}
            .
          </p>
        ) : null}
      </section>

      <section aria-label="Consolidation" className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Consolider</h3>
        {replies.length < 2 ? (
          <Alert tone="info">Attendez au moins deux réponses pour consolider.</Alert>
        ) : null}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Select
            label="Directeur pilote"
            value={leadId}
            onChange={(e) => setLeadId(e.target.value)}
          >
            <option value="">Pilote de la mission</option>
            {participants.map((p) => (
              <option key={p.agentId} value={p.agentId}>
                {p.displayName}
              </option>
            ))}
          </Select>
          <Textarea
            label="Précision (facultatif)"
            rows={2}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            maxLength={2000}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={disabled || busy || replies.length < 2}
            onClick={() => onConsolidate(input())}
          >
            Consolider les réponses
          </Button>
          <Button
            disabled={disabled || busy || replies.length < 1}
            onClick={() => onDeliverable(input())}
          >
            Produire le livrable commun
          </Button>
        </div>
      </section>

      {syntheses.length > 0 ? (
        <section aria-label="Synthèses">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Synthèse</h3>
          <ol className="mt-2 flex flex-col gap-3">
            {syntheses.slice(-1).map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
          </ol>
        </section>
      ) : null}
      {deliverables.length > 0 ? (
        <section aria-label="Livrables">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
            Livrable commun <Badge tone="accent">publié dans les rapports</Badge>
          </h3>
          <ol className="mt-2 flex flex-col gap-3">
            {deliverables.slice(-1).map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
          </ol>
        </section>
      ) : null}
      {consultations.length > 0 ? (
        <section aria-label="Échanges entre directeurs">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Échanges entre directeurs ({Math.ceil(consultations.length / 2)})
          </h3>
          <ol className="mt-2 flex flex-col gap-3">
            {consultations.map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
