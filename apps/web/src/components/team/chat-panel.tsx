"use client";

import type {
  OpenCodeAgent,
  OpenCodeMessage,
  OpenCodeThread,
  OpenCodeThreadDetail,
} from "@primeo/shared";
import { Alert, Badge, Button, EmptyState, Textarea, useToast } from "@primeo/ui";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ChatActions {
  refresh: (threadId: string) => Promise<ActionResult<OpenCodeThreadDetail>>;
  send: (
    threadId: string,
    content: string,
  ) => Promise<ActionResult<{ thread: OpenCodeThread; message: OpenCodeMessage }>>;
  interrupt: (threadId: string) => Promise<ActionResult<{ ok: true }>>;
  decidePermission: (
    id: string,
    input: { decision: "once" | "reject"; message?: string | undefined },
  ) => Promise<ActionResult<{ ok: true }>>;
}

interface MessageError {
  message: string;
  type: string | null;
  status: number | null;
  notice: string | null;
}

function errorOf(message: OpenCodeMessage): MessageError | null {
  const raw = message.metadata.error;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const text =
    typeof record.message === "string" && record.message.trim().length > 0
      ? record.message.trim()
      : "Erreur du fournisseur d'IA.";
  const notice =
    typeof message.metadata.connectorNotice === "string" ? message.metadata.connectorNotice : null;
  return {
    message: text,
    type: typeof record.type === "string" ? record.type : null,
    status: typeof record.status === "number" ? record.status : null,
    notice,
  };
}

function friendlyError(error: MessageError): string {
  if (error.status === 429 || (error.type ?? "").toLowerCase().includes("limit")) {
    return "Quota du fournisseur d'IA atteint (HTTP 429). Réessayez plus tard ou choisissez un autre modèle.";
  }
  if (error.notice) return error.notice;
  return error.message;
}

const frTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

const STATUS_LABEL: Record<OpenCodeMessage["status"], string | null> = {
  queued: "En file d'attente — Primeo Link doit être en ligne pour transmettre le message.",
  sent: "Transmis à OpenCode.",
  streaming: "Réponse en cours…",
  done: null,
  error: "Erreur",
};

/**
 * Conversation directe fondateur ↔ agent OpenCode. Le message part dans la file Primeo Link,
 * l'agent répond côté Termux, et la réponse remonte par sondage toutes les 3 secondes.
 * Les demandes de permission éventuelles n'acceptent que « Autoriser une fois » ou « Refuser ».
 */
export function ChatPanel({
  initial,
  agent,
  canManage,
  connectorOnline,
  actions,
}: {
  initial: OpenCodeThreadDetail;
  agent: OpenCodeAgent;
  canManage: boolean;
  connectorOnline: boolean | null;
  actions: ChatActions;
}) {
  const { toast } = useToast();
  const [detail, setDetail] = useState(initial);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const [interrupting, startInterrupting] = useTransition();
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const refresh = actions.refresh;
  const threadId = detail.thread.id;

  // Sondage régulier : les réponses des agents arrivent de façon asynchrone via Primeo Link.
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const tick = async () => {
      if (inFlight) return;
      if (typeof document !== "undefined" && document.hidden) return;
      inFlight = true;
      try {
        const result = await refresh(threadId);
        if (!cancelled && result.ok) setDetail(result.data);
      } catch {
        // Le prochain cycle réessaiera ; pas de bruit visuel pour un incident transitoire.
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => void tick(), 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [refresh, threadId]);

  const lastMessageContent = detail.messages.at(-1)?.content;
  useEffect(() => {
    const node = bottomRef.current;
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "end" });
    }
  }, [detail.messages.length, lastMessageContent, detail.pendingPermissions.length]);

  const reload = async () => {
    const result = await refresh(threadId);
    if (result.ok) setDetail(result.data);
  };

  const submit = () => {
    const content = draft.trim();
    if (!content || !canManage) return;
    startSending(async () => {
      const result = await actions.send(threadId, content);
      if (result.ok) {
        setDraft("");
        setError(null);
        toast({ title: "Message envoyé à l'agent", tone: "success" });
        await reload();
      } else {
        setError(result.message);
      }
    });
  };

  const interrupt = () =>
    startInterrupting(async () => {
      const result = await actions.interrupt(threadId);
      if (result.ok) {
        toast({ title: "Interruption demandée", tone: "success" });
        await reload();
      } else {
        setError(result.message);
      }
    });

  const decidePermission = (id: string, decision: "once" | "reject") => {
    setDecidingId(id);
    void (async () => {
      const result = await actions.decidePermission(id, { decision });
      setDecidingId(null);
      if (result.ok) {
        toast({
          title: decision === "once" ? "Permission accordée une fois" : "Permission refusée",
          tone: "success",
        });
        setError(null);
        await reload();
      } else {
        setError(result.message);
      }
    })();
  };

  const hasStreaming = detail.messages.some((message) => message.status === "streaming");
  const pending = detail.pendingPermissions;

  return (
    <div className="flex flex-col gap-4">
      {connectorOnline === false ? (
        <Alert tone="warning" title="Primeo Link est hors ligne">
          Les messages envoyés restent en file d&apos;attente et seront transmis dès que le
          connecteur Termux sera reconnecté.
        </Alert>
      ) : null}
      {connectorOnline === null ? (
        <Alert tone="info">
          État de Primeo Link inconnu : les réponses peuvent tarder tant que le connecteur
          n&apos;est pas synchronisé.
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm text-muted">
            <span
              aria-hidden
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: agent.color ?? "#1f6feb" }}
            />
            <span className="font-medium text-ink">{agent.displayName}</span>
            <code className="text-xs text-subtle">{agent.opencodeId}</code>
            {agent.modelName ? <Badge tone="neutral">{agent.modelName}</Badge> : null}
          </div>
          {canManage && hasStreaming ? (
            <Button size="sm" variant="secondary" loading={interrupting} onClick={interrupt}>
              Interrompre l&apos;agent
            </Button>
          ) : null}
        </div>

        <div
          aria-label={`Conversation avec ${agent.displayName}`}
          className="flex max-h-[32rem] min-h-[16rem] flex-col gap-3 overflow-y-auto rounded-xl border border-line/80 bg-surface-muted/40 p-4"
        >
          {detail.messages.length === 0 ? (
            <EmptyState
              icon="communications"
              title="Démarrez la conversation"
              description={`Écrivez à ${agent.displayName} : le message est mis en file pour Primeo Link, puis transmis à OpenCode sur Termux.`}
              className="py-8"
            />
          ) : (
            detail.messages.map((message) => {
              const isUser = message.role === "user";
              const messageError = errorOf(message);
              const statusLabel = STATUS_LABEL[message.status];
              return (
                <div
                  key={message.id}
                  className={`flex flex-col gap-1 ${isUser ? "items-end" : "items-start"}`}
                >
                  <div className="flex items-center gap-2 text-[11px] text-subtle">
                    <span className="font-semibold text-muted">
                      {isUser
                        ? "Vous"
                        : message.role === "assistant"
                          ? agent.displayName
                          : "Système"}
                    </span>
                    <span>{frTime(message.createdAt)}</span>
                  </div>
                  <div
                    className={`max-w-[90%] whitespace-pre-wrap break-words rounded-xl px-4 py-2.5 text-sm leading-relaxed shadow-xs sm:max-w-[80%] ${
                      isUser
                        ? "bg-brand text-on-brand"
                        : "border border-line/80 bg-surface text-ink"
                    }`}
                  >
                    {message.content ? <p>{message.content}</p> : null}
                    {message.status === "streaming" && !message.content ? (
                      <p className="animate-pulse text-muted">…</p>
                    ) : null}
                    {messageError ? (
                      <div
                        role="alert"
                        className={
                          isUser
                            ? "mt-2 rounded-md bg-white/15 px-3 py-2 text-xs text-white"
                            : "mt-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs leading-relaxed text-danger-ink"
                        }
                      >
                        <p className="font-semibold">Réponse en erreur</p>
                        <p>{friendlyError(messageError)}</p>
                        {messageError.type || messageError.status ? (
                          <p className="mt-0.5 opacity-80">
                            {[
                              messageError.type,
                              messageError.status ? `HTTP ${messageError.status}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            {messageError.message !== friendlyError(messageError)
                              ? ` — ${messageError.message}`
                              : ""}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {statusLabel ? (
                    <span
                      className={`text-[11px] ${
                        message.status === "error"
                          ? "text-danger-ink"
                          : message.status === "queued"
                            ? "text-warning-ink"
                            : "text-subtle"
                      }`}
                    >
                      {statusLabel}
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {pending.length > 0 ? (
        <section aria-label="Demandes de permission en attente" className="flex flex-col gap-3">
          {pending.map((permission) => (
            <Alert
              key={permission.id}
              tone="warning"
              title="Permission d'outil demandée par l'agent"
            >
              <div className="flex flex-col gap-2">
                <p>
                  Action : <code className="font-mono text-xs">{permission.action}</code>
                  {permission.resources.length > 0 ? (
                    <>
                      {" "}
                      sur{" "}
                      <span className="font-mono text-xs">{permission.resources.join(", ")}</span>
                    </>
                  ) : null}
                </p>
                {permission.message ? (
                  <p className="text-xs opacity-90">{permission.message}</p>
                ) : null}
                {canManage ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      loading={decidingId === permission.id}
                      disabled={decidingId !== null}
                      onClick={() => decidePermission(permission.id, "once")}
                    >
                      Autoriser une fois
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={decidingId === permission.id}
                      disabled={decidingId !== null}
                      onClick={() => decidePermission(permission.id, "reject")}
                    >
                      Refuser
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs">Seul le fondateur peut répondre à cette demande.</p>
                )}
                <p className="text-[11px] opacity-80">
                  « Autoriser une fois » ne vaut que pour cette exécution — l&apos;option « toujours
                  » est volontairement interdite.
                </p>
              </div>
            </Alert>
          ))}
        </section>
      ) : null}

      {canManage ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="flex flex-col gap-2"
        >
          <Textarea
            id="team-message"
            label={`Message à ${agent.displayName}`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={12_000}
            rows={3}
            placeholder="Écrivez votre instruction ou votre question…"
            disabled={sending}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-subtle">
              {draft.length}/12 000 caractères · réponse affichée automatiquement (sondage toutes
              les 3 s). Aucune exécution N1/N2 sans votre approbation.
            </p>
            <Button type="submit" loading={sending} disabled={draft.trim().length === 0}>
              Envoyer
            </Button>
          </div>
        </form>
      ) : (
        <Alert tone="info">
          Lecture seule : votre rôle ne permet pas de dialoguer avec les agents (permission{" "}
          <code className="font-mono">opencode.manage</code> requise).
        </Alert>
      )}
    </div>
  );
}
