"use client";

import type { InvokeRequest, InvokeResult, ToolCallReport } from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Textarea } from "@primeo/ui";
import { useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export type InvokeAction = (input: InvokeRequest) => Promise<ActionResult<InvokeResult>>;

interface Turn {
  id: string;
  role: "user" | "agent";
  text: string;
  tools?: ToolCallReport[];
  meta?: string;
}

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

/**
 * Conversation avec l'agent : chaque envoi appelle le moteur d'invocation (contexte, mémoire,
 * outils, traçabilité). Les outils utilisés et les validations demandées sont visibles.
 */
export function AgentChat({
  agentName,
  canInvoke,
  active,
  invoke,
  communicationHref,
}: {
  agentName: string;
  canInvoke: boolean;
  active: boolean;
  invoke: InvokeAction;
  /** Lien vers le Centre de communication (réponses en direct, historique, pièces jointes). */
  communicationHref?: string;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const conversationId = useRef<string | undefined>(undefined);
  const counter = useRef(0);
  const nextId = () => `t${(counter.current += 1)}`;

  function send(event?: FormEvent) {
    event?.preventDefault();
    const message = text.trim();
    if (!message || pending) return;
    setTurns((current) => [...current, { id: nextId(), role: "user", text: message }]);
    setText("");
    setError(null);
    startTransition(async () => {
      const result = await invoke({
        message,
        ...(conversationId.current ? { conversationId: conversationId.current } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      conversationId.current = result.data.conversationId;
      setTurns((current) => [
        ...current,
        {
          id: nextId(),
          role: "agent",
          text: result.data.reply,
          tools: result.data.toolCalls,
          meta: `${result.data.model} · ${result.data.usage.inputTokens + result.data.usage.outputTokens} jetons`,
        },
      ]);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send();
  }

  const disabled = !canInvoke || !active;
  return (
    <Card>
      <CardHeader
        title={`Converser avec ${agentName}`}
        description="L'agent répond avec ses instructions, sa mémoire et ses outils autorisés. Chaque échange est enregistré et tracé."
      />
      <CardBody>
        {!canInvoke ? (
          <Alert tone="info">Vous n&apos;avez pas le droit de faire travailler cet agent.</Alert>
        ) : !active ? (
          <Alert tone="warning">Cet agent n&apos;est pas actif : activez-le pour lui parler.</Alert>
        ) : null}
        <ol
          aria-label="Conversation"
          aria-live="polite"
          className="flex max-h-[28rem] flex-col gap-3 overflow-y-auto"
        >
          {turns.length === 0 ? (
            <li className="text-sm text-muted">
              Posez une question ou confiez une demande à {agentName}.
            </li>
          ) : null}
          {turns.map((turn) => (
            <li
              key={turn.id}
              className={
                turn.role === "user"
                  ? "ml-8 self-end rounded-lg bg-brand-soft px-3 py-2 text-sm text-ink"
                  : "mr-8 self-start rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink"
              }
            >
              <p className="mb-1 text-xs font-medium text-muted">
                {turn.role === "user" ? "Vous" : agentName}
              </p>
              <p className="whitespace-pre-wrap">{turn.text}</p>
              {turn.tools && turn.tools.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-2">
                  {turn.tools.map((tool, index) => (
                    <li key={`${tool.tool}-${index}`}>
                      <Badge tone={TOOL_TONE[tool.status]}>
                        {tool.tool} · {TOOL_LABEL[tool.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
              {turn.meta ? <p className="mt-1 text-xs text-subtle">{turn.meta}</p> : null}
            </li>
          ))}
          {pending ? (
            <li className="text-sm text-muted" role="status">
              {agentName} réfléchit…
            </li>
          ) : null}
        </ol>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <form onSubmit={send} className="grid grid-cols-1 gap-3" noValidate>
          <Textarea
            label="Votre message"
            hint="Ctrl + Entrée pour envoyer."
            rows={3}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            maxLength={20000}
            disabled={disabled}
          />
          <div>
            <Button type="submit" loading={pending} disabled={disabled || text.trim() === ""}>
              Envoyer
            </Button>
          </div>
        </form>
        {communicationHref ? (
          <p className="text-xs text-muted">
            Pour des réponses en direct, un historique complet et des pièces jointes,{" "}
            <a href={communicationHref} className="font-medium text-brand underline">
              ouvrez la conversation dans le Centre de communication
            </a>
            .
          </p>
        ) : null}
      </CardBody>
    </Card>
  );
}
