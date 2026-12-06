import type { AttachmentRef, ChatMessage, ToolCallReport } from "@primeo/shared";
import { Avatar, Badge, cx } from "@primeo/ui";
import type { ReactNode } from "react";
import type { LiveConsult, LiveTurn } from "./live-state";

const TOOL_TONE = {
  ok: "success",
  error: "danger",
  denied: "danger",
  pending_approval: "warning",
  simulated: "brand",
} as const;
const TOOL_LABEL = {
  ok: "réussi",
  error: "erreur",
  denied: "refusé",
  pending_approval: "à valider",
  simulated: "simulé",
} as const;

export const KIND_LABELS: Record<string, string> = {
  synthesis: "Synthèse",
  deliverable: "Livrable commun",
  consultation: "Consultation",
  consultation_reply: "Réponse à une consultation",
};

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0).replace(".", ",")} s`;
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} o`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} Ko`;
  return `${(size / (1024 * 1024)).toFixed(1)} Mo`;
}

/** Métadonnées d'une réponse : modèle, jetons consommés, durée. */
export function ReplyMeta({
  model,
  inputTokens,
  outputTokens,
  durationMs,
}: {
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
}) {
  const tokens =
    inputTokens !== null && outputTokens !== null
      ? `${(inputTokens + outputTokens).toLocaleString("fr-FR")} jetons (${inputTokens.toLocaleString("fr-FR")} entrée · ${outputTokens.toLocaleString("fr-FR")} sortie)`
      : null;
  const parts = [model, tokens, durationMs !== null ? formatDuration(durationMs) : null].filter(
    (part): part is string => part !== null,
  );
  if (parts.length === 0) return null;
  return (
    <p className="mt-2 text-xs text-subtle" data-testid="reply-meta">
      {parts.join(" · ")}
    </p>
  );
}

export function ToolBadges({ tools }: { tools: ToolCallReport[] }) {
  if (tools.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Outils utilisés">
      {tools.map((tool, index) => (
        <li key={`${tool.tool}-${index}`}>
          <Badge tone={TOOL_TONE[tool.status]}>
            {tool.tool} · {TOOL_LABEL[tool.status]}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

export function AttachmentChips({ attachments }: { attachments: AttachmentRef[] }) {
  if (attachments.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Pièces jointes">
      {attachments.map((file) => (
        <li key={file.fileId}>
          <a
            href={`/files/${file.fileId}/download`}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink hover:bg-surface-muted"
          >
            <span aria-hidden>📎</span>
            {file.name}
            <span className="text-subtle">{formatBytes(file.sizeBytes)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Message enregistré : PDG à droite, directeurs à gauche ; synthèse, livrable et consultations distingués. */
export function MessageBubble({
  message,
  actions,
  children,
}: {
  message: ChatMessage;
  /** Boutons sous le message (modifier, écouter, régénérer…). */
  actions?: ReactNode;
  /** Remplace le texte (éditeur en ligne). */
  children?: ReactNode;
}) {
  const mine = message.senderType === "user";
  const kind = message.kind ? (KIND_LABELS[message.kind] ?? null) : null;
  const consult = message.kind === "consultation" || message.kind === "consultation_reply";
  return (
    <li
      className={cx("flex gap-3", mine ? "flex-row-reverse" : "flex-row")}
      data-kind={message.kind ?? undefined}
    >
      {!mine ? <Avatar name={message.senderName ?? "Agent"} size="sm" /> : null}
      <div
        className={cx(
          "max-w-[85%] rounded-lg px-3 py-2 text-sm text-ink",
          mine && "bg-brand-soft",
          !mine && !consult && "border border-line bg-surface",
          consult && "border border-dashed border-line bg-surface-muted",
          message.kind === "synthesis" && "border-brand",
          message.kind === "deliverable" && "border-accent",
        )}
      >
        <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
          {mine ? "Vous" : (message.senderName ?? "Agent")}
          {kind ? (
            <Badge tone={message.kind === "deliverable" ? "accent" : "brand"}>{kind}</Badge>
          ) : null}
        </p>
        {children ?? <p className="whitespace-pre-wrap">{message.content}</p>}
        <AttachmentChips attachments={message.attachments} />
        {!mine ? <ToolBadges tools={message.toolCalls} /> : null}
        {!mine ? (
          <ReplyMeta
            model={message.model}
            inputTokens={message.inputTokens}
            outputTokens={message.outputTokens}
            durationMs={message.durationMs}
          />
        ) : null}
        {actions ? <div className="mt-2 flex flex-wrap items-center gap-1">{actions}</div> : null}
      </div>
    </li>
  );
}

const STATUS_LABEL: Record<LiveTurn["status"], string> = {
  running: "rédige…",
  done: "a répondu",
  skipped: "n'intervient pas",
  error: "n'a pas pu répondre",
};

/** Réponse en train d'arriver : texte au fil de l'eau, outils, état et, à la fin, métadonnées. */
export function LiveTurnCard({ turn }: { turn: LiveTurn }) {
  return (
    <li
      className="flex gap-3"
      data-status={turn.status}
      aria-busy={turn.status === "running"}
      data-testid={`live-turn-${turn.agentId}`}
    >
      <Avatar name={turn.agentName} size="sm" />
      <div className="min-w-0 max-w-[85%] flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">
        <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
          {turn.agentName}
          <span className="font-normal text-subtle">{STATUS_LABEL[turn.status]}</span>
        </p>
        {turn.status === "error" ? (
          <p className="text-danger">{turn.error}</p>
        ) : turn.status === "skipped" ? null : (
          <p className="whitespace-pre-wrap">
            {turn.text}
            {turn.status === "running" ? (
              <span
                className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse bg-brand"
                aria-hidden
              />
            ) : null}
          </p>
        )}
        <ToolBadges tools={turn.tools} />
        {turn.result && !turn.result.skipped ? (
          <ReplyMeta
            model={turn.result.model}
            inputTokens={turn.result.usage.inputTokens}
            outputTokens={turn.result.usage.outputTokens}
            durationMs={turn.result.durationMs}
          />
        ) : null}
      </div>
    </li>
  );
}

const CONSULT_LABEL = {
  asked: "interroge",
  answered: "a obtenu une réponse de",
  refused: "s'est vu refuser une réponse par",
} as const;

/** Échanges entre directeurs pendant le tour (consultations), en continu. */
export function ConsultNotes({
  consults,
  nameOf,
}: {
  consults: LiveConsult[];
  nameOf: (agentId: string | null) => string;
}) {
  if (consults.length === 0) return null;
  return (
    <ul aria-label="Échanges entre directeurs" className="flex flex-col gap-1 text-xs text-muted">
      {consults.map((consult) => (
        <li key={consult.id} className="rounded-md border border-dashed border-line px-2 py-1">
          <span className="font-medium text-ink">{nameOf(consult.fromAgentId)}</span>{" "}
          {CONSULT_LABEL[consult.status]}{" "}
          <span className="font-medium text-ink">{nameOf(consult.toAgentId)}</span> —{" "}
          {consult.detail}
        </li>
      ))}
    </ul>
  );
}
