"use client";

import type {
  OpenCodeAgent,
  OpenCodeMessage,
  OpenCodeOverview,
  OpenCodeThread,
  OpenCodeThreadDetail,
  TeamRequest,
} from "@primeo/shared";
import { Alert, Badge, Button, EmptyState, Icon, Textarea, useToast } from "@primeo/ui";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import {
  agentAvailability,
  asRecord,
  dedupeMessages,
  deliverablePaths,
  frDateTime,
  messageErrorInfo,
  readString,
  type ConnectorRuntime,
} from "./team-overview";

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
  decideRequest?: (
    id: string,
    input: { decision: "approved" | "refused"; comment?: string | undefined },
  ) => Promise<ActionResult<{ ok: true; decisionId: string }>>;
}

const STATUS_BADGE: Record<
  OpenCodeMessage["status"],
  { label: string; tone: "warning" | "brand" | "accent" | "success" | "danger" }
> = {
  queued: { label: "En file d'attente", tone: "warning" },
  sent: { label: "Transmis", tone: "brand" },
  streaming: { label: "En cours", tone: "accent" },
  done: { label: "Terminé", tone: "success" },
  error: { label: "Erreur", tone: "danger" },
};

function initials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s/_-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "IA";
  const first = parts[0] ?? "IA";
  const second = parts[1];
  return (second ? `${first[0] ?? ""}${second[0] ?? ""}` : first.slice(0, 2)).toUpperCase();
}

function fallbackConnector(online: boolean | null): ConnectorRuntime {
  const status: ConnectorRuntime["status"] =
    online === null ? "unknown" : online ? "online" : "offline";
  return {
    present: online !== null,
    online,
    stale: online !== true,
    lastSeenAt: null,
    host: null,
    quotaUntil: null,
    quotaTime: null,
    activeSessions: [],
    blockedForms: null,
    status,
    label:
      online === null
        ? "Primeo Link non appairé"
        : online
          ? "Primeo Link en ligne"
          : "Primeo Link hors ligne",
  };
}

function messageBody(message: OpenCodeMessage, hasError: boolean): string {
  const content = message.content.trim();
  if (content) return content;
  if (hasError) return "Échec de la réponse — détail dans « Détails techniques ».";
  if (message.status === "streaming") return "Réponse en cours…";
  if (message.status === "queued") return "Message en attente de transmission par Primeo Link…";
  if (message.status === "sent") return "Message transmis à l'agent…";
  return "Aucun texte renvoyé par l'agent pour ce message.";
}

const TECHNICAL_LINE_RE =
  /^\s*(?:[-*]\s*)?(?:\$|>|```|\{|\[|\/|https?:\/\/|\bnode\s|\bffmpeg\s|\bffprobe\s|\bpg\b|\bsql\b|\bHTTP\s?\d{3}\b|\bchemins?\b|\b(?:sha256|stack trace|exception|traceback|session\s|msg_|ses_|https?:\/\/|\.mp4\b|\.json\b|\.sql\b|\.log\b|\.tsx?\b|\.mjs\b))/i;

/** Niveau 1 : résumé court, naturel et orienté résultats pour le Fondateur. */
export function founderSummary(raw: string): { summary: string; technical: boolean } {
  const text = raw.trim();
  if (!text) return { summary: text, technical: false };
  const lines = text.split(/\r?\n/);
  let technical = false;
  const natural: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (TECHNICAL_LINE_RE.test(trimmed)) {
      technical = true;
      continue;
    }
    natural.push(trimmed);
  }
  const joined = natural.join(" ");
  const max = 320;
  const truncated = joined.length > max;
  const summary = truncated ? `${joined.slice(0, max).replace(/\s+\S*$/, "")}…` : joined;
  if (summary) return { summary, technical: technical || truncated || natural.length < lines.filter((l) => l.trim()).length };
  // Message purement technique : premier libellé court, sans inventer de contenu.
  const first = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? text;
  return { summary: first.length > 140 ? `${first.slice(0, 140)}…` : first, technical: true };
}

/**
 * Conversation directe fondateur ↔ agent OpenCode. Les messages partent dans la file Primeo Link,
 * l'agent répond côté Termux, et la réponse remonte par sondage toutes les 3 secondes.
 * Aucun contenu fictif : seuls les messages réellement synchronisés sont affichés.
 */
export function ChatPanel({
  initial,
  agent,
  canManage,
  connectorOnline,
  actions,
  connector = null,
  overview = null,
  linkedRequests = [],
  showConnectionBanner = true,
}: {
  initial: OpenCodeThreadDetail;
  agent: OpenCodeAgent;
  canManage: boolean;
  connectorOnline: boolean | null;
  actions: ChatActions;
  connector?: ConnectorRuntime | null;
  overview?: OpenCodeOverview | null;
  linkedRequests?: TeamRequest[];
  showConnectionBanner?: boolean;
}) {
  const { toast } = useToast();
  const [detail, setDetail] = useState(initial);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const [interrupting, startInterrupting] = useTransition();
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const refresh = actions.refresh;
  const threadId = detail.thread.id;
  const connectorRuntime = connector ?? fallbackConnector(connectorOnline);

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
        if (!cancelled) {
          if (result.ok) {
            setDetail(result.data);
            setPollError(null);
          } else {
            setPollError(result.message);
          }
        }
      } catch (cause) {
        if (!cancelled) {
          setPollError(
            `Actualisation de la conversation impossible : ${cause instanceof Error ? cause.message : String(cause)}`,
          );
        }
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

  const messages = useMemo(() => dedupeMessages(detail.messages), [detail.messages]);
  const lastMessageContent = messages.at(-1)?.content;
  const lastSignature = `${detail.messages.length}|${detail.pendingPermissions.length}|${detail.messages.at(-1)?.updatedAt ?? ""}`;
  useEffect(() => {
    const node = bottomRef.current;
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "end" });
    }
  }, [lastSignature, lastMessageContent]);

  const reload = async () => {
    const result = await refresh(threadId);
    if (result.ok) {
      setDetail(result.data);
      setPollError(null);
    } else {
      setError(result.message);
    }
  };

  const submit = (contentOverride?: string) => {
    const content = (contentOverride ?? draft).trim();
    if (!content || !canManage) return;
    startSending(async () => {
      const result = await actions.send(threadId, content);
      if (result.ok) {
        if (!contentOverride) setDraft("");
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
        setError(null);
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

  const decideRequest = (id: string, decision: "approved" | "refused") => {
    if (!actions.decideRequest) return;
    setDecidingId(id);
    void (async () => {
      const result = await actions.decideRequest!(id, { decision });
      setDecidingId(null);
      if (result.ok) {
        toast({
          title: decision === "approved" ? "Demande approuvée" : "Demande refusée",
          tone: "success",
        });
        setError(null);
        await reload();
      } else {
        setError(result.message);
      }
    })();
  };

  const availability = agentAvailability({
    agent,
    connector: connectorRuntime,
    thread: detail.thread,
    messages,
    permissions: detail.pendingPermissions,
  });

  const hasStreaming = messages.some((message) => message.status === "streaming");
  const sessionActive = Boolean(
    detail.thread.opencodeSessionId &&
    connectorRuntime.activeSessions.some((session) =>
      session.includes(detail.thread.opencodeSessionId ?? "\u0000"),
    ),
  );
  const pending = detail.pendingPermissions;
  const lastUserMessage = [...messages]
    .reverse()
    .find((message) => message.role === "user" && message.content.trim().length > 0);
  const lastMessage = messages.at(-1);
  const canRetry =
    canManage &&
    !sending &&
    lastMessage?.status === "error" &&
    Boolean(lastUserMessage?.content.trim());

  const missions = overview?.snapshot.missions ?? [];
  const findMission = (reference: string | null) => {
    if (!reference) return null;
    const needle = reference.toLowerCase();
    return (
      missions.find((mission) => mission.id.toLowerCase() === needle) ??
      missions.find((mission) => mission.title.toLowerCase() === needle) ??
      null
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {showConnectionBanner ? (
        <>
          {connectorRuntime.status === "offline" ? (
            <Alert tone="warning" title="Primeo Link hors ligne">
              {connectorRuntime.label}. Les messages envoyés restent en file d&apos;attente et
              seront transmis dès que le connecteur Termux sera reconnecté.
            </Alert>
          ) : null}
          {connectorRuntime.status === "quota" ? (
            <Alert
              tone="warning"
              title={`Quota gratuit atteint jusqu'à ${connectorRuntime.quotaTime}`}
            >
              Le fournisseur d&apos;IA refuse temporairement de nouvelles réponses. Les messages
              restent en file et pourront être relancés après cette heure.
            </Alert>
          ) : null}
          {connectorRuntime.status === "unknown" && connectorOnline === null ? (
            <Alert tone="info">
              État de Primeo Link inconnu : les réponses peuvent tarder tant que le connecteur
              n&apos;est pas synchronisé.
            </Alert>
          ) : null}
        </>
      ) : null}
      {connectorRuntime.blockedForms !== null && connectorRuntime.blockedForms > 0 ? (
        <Alert tone="warning" title="Formulaires bloqués auto-annulés">
          {connectorRuntime.blockedForms} formulaire
          {connectorRuntime.blockedForms > 1 ? "s" : ""} bloqué
          {connectorRuntime.blockedForms > 1 ? "s" : ""} par le fournisseur et annulé
          {connectorRuntime.blockedForms > 1 ? "s" : ""} automatiquement par Primeo Link.
        </Alert>
      ) : null}
      {pollError ? (
        <Alert tone="danger" title="Actualisation en échec">
          {pollError}
        </Alert>
      ) : null}
      {error ? (
        <Alert tone="danger" title="Action impossible">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-surface p-3 shadow-xs sm:p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm"
              style={{ backgroundColor: agent.color || "var(--pm-brand)" }}
            >
              {initials(agent.displayName)}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-bold text-ink">{agent.displayName}</span>
                <Badge tone={availability.tone} dot>
                  {availability.label}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-subtle">
                <code className="rounded-md bg-surface-muted px-1.5 py-0.5">
                  {agent.opencodeId}
                </code>
                {agent.modelName ? <Badge tone="neutral">{agent.modelName}</Badge> : null}
                {detail.thread.opencodeSessionId ? (
                  <code className="rounded-md bg-surface-muted px-1.5 py-0.5">
                    session {detail.thread.opencodeSessionId}
                  </code>
                ) : null}
              </div>
              {availability.hint ? (
                <p className="text-[11px] text-muted">{availability.hint}</p>
              ) : null}
            </div>
          </div>
          {canManage && (hasStreaming || sessionActive) ? (
            <Button size="sm" variant="secondary" loading={interrupting} onClick={interrupt}>
              Interrompre l&apos;agent
            </Button>
          ) : null}
        </div>

        <div
          aria-label={`Conversation avec ${agent.displayName}`}
          className="flex max-h-[60vh] min-h-[18rem] flex-col gap-3 overflow-y-auto rounded-2xl border border-line bg-surface-muted/40 p-3 shadow-xs sm:p-4"
        >
          {messages.length === 0 ? (
            <EmptyState
              icon="communications"
              title="Aucun message synchronisé"
              description={`Aucun échange n'a encore été remonté pour cette conversation avec ${agent.displayName}. Votre premier message sera déposé dans la file Primeo Link.`}
              className="py-8"
            />
          ) : (
            messages.map((message) => {
              const isUser = message.role === "user";
              const isSystem = message.role === "system";
              const errorInfo = messageErrorInfo(message);
              const status = STATUS_BADGE[message.status];
              const meta = asRecord(message.metadata);
              const model = readString(meta.model);
              const missionRef = readString(meta.missionId) ?? readString(meta.missionReference);
              const mission = findMission(missionRef);
              const paths = deliverablePaths(meta);
              const body = messageBody(message, Boolean(errorInfo));
              const split = isUser ? { summary: body, technical: false } : founderSummary(body);
              const hasTechnicalDetails =
                !isUser &&
                (split.technical ||
                  Boolean(errorInfo) ||
                  Boolean(mission || missionRef || model || paths.length > 0));

              return (
                <div
                  key={message.opencodeMessageId ?? message.id}
                  className={`flex flex-col gap-1 ${isUser ? "items-end" : isSystem ? "items-center" : "items-start"}`}
                >
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-subtle">
                    <span className="font-semibold text-muted">
                      {isUser ? "Vous" : isSystem ? "Système" : agent.displayName}
                    </span>
                    <time dateTime={message.createdAt}>{frDateTime(message.createdAt)}</time>
                    <Badge tone={status.tone}>{status.label}</Badge>
                    {errorInfo && !isUser ? <Badge tone="danger">Échec · détails ci-dessous</Badge> : null}
                  </div>
                  <div
                    className={`max-w-[95%] whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[82%] ${
                      isUser
                        ? "bg-brand text-on-brand shadow-brand"
                        : isSystem
                          ? "border border-line bg-surface-muted text-muted shadow-xs"
                          : "border border-line bg-surface text-ink shadow-md"
                    }`}
                  >
                    <p
                      className={
                        isUser && message.status === "streaming" ? "animate-pulse" : undefined
                      }
                    >
                      {split.summary}
                    </p>
                    {hasTechnicalDetails ? (
                      <details className="group mt-2.5 rounded-xl border border-line/70 bg-surface-muted/60 text-xs text-muted">
                        <summary className="no-marker flex min-h-9 cursor-pointer items-center justify-between gap-2 px-3 py-1.5 font-semibold text-ink">
                          <span className="inline-flex items-center gap-2">
                            <Icon name="chevron-right" className="h-3.5 w-3.5 transition group-open:rotate-90" />
                            Détails techniques
                          </span>
                          {errorInfo ? <Badge tone="danger">erreur</Badge> : null}
                        </summary>
                        <div className="flex flex-col gap-2 border-t border-line/70 px-3 py-2.5">
                          {split.technical && message.content.trim() ? (
                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-bold tracking-wider uppercase">
                                Réponse complète (logs, commandes, chemins)
                              </span>
                              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface p-2 font-mono text-[11px] text-ink">
                                {message.content.trim()}
                              </pre>
                            </div>
                          ) : null}
                          {errorInfo ? (
                            <div
                              role="alert"
                              className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 leading-relaxed text-danger-ink"
                            >
                              <p className="font-bold">
                                Erreur
                                {errorInfo.type || errorInfo.status
                                  ? ` · ${[
                                      errorInfo.type,
                                      errorInfo.status ? `HTTP ${errorInfo.status}` : null,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}`
                                  : ""}
                              </p>
                              <p className="mt-0.5 [overflow-wrap:anywhere]">{errorInfo.cause}</p>
                              {errorInfo.notice ? (
                                <p className="mt-0.5 [overflow-wrap:anywhere] opacity-90">
                                  {errorInfo.notice}
                                </p>
                              ) : null}
                              {errorInfo.retryAt && errorInfo.retryAfterMs !== null ? (
                                <p className="mt-1 font-semibold">
                                  Nouvelle tentative possible à {errorInfo.retryAt} (délai transmis :{" "}
                                  {Math.round(errorInfo.retryAfterMs / 1000)} s).
                                </p>
                              ) : null}
                            </div>
                          ) : null}
                          {mission ? (
                            <p>
                              Mission réelle :{" "}
                              <span className="font-semibold text-ink">{mission.title}</span>
                              {mission.status ? ` · ${mission.status}` : ""}
                            </p>
                          ) : missionRef ? (
                            <p>
                              Référence mission transmise :{" "}
                              <code className="rounded bg-surface px-1 py-0.5 text-ink">
                                {missionRef}
                              </code>
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-1.5">
                            {model ? <Badge tone="neutral">modèle : {model}</Badge> : null}
                            {detail.thread.opencodeSessionId ? (
                              <code className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-ink">
                                session {detail.thread.opencodeSessionId}
                              </code>
                            ) : null}
                          </div>
                          {paths.length > 0 ? (
                            <p className="[overflow-wrap:anywhere]">
                              Chemin(s) de livrable présent(s) dans les métadonnées :{" "}
                              {paths.map((path) => (
                                <code
                                  key={path}
                                  className="mr-1.5 rounded bg-surface px-1 py-0.5 text-ink"
                                >
                                  {path}
                                </code>
                              ))}
                              <span className="text-subtle">
                                (chemins réels, aucun téléchargement depuis cette messagerie)
                              </span>
                            </p>
                          ) : null}
                        </div>
                      </details>
                    ) : null}
                  </div>
                  {message.id === lastMessage?.id && canRetry && lastUserMessage ? (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={sending}
                        onClick={() => submit(lastUserMessage.content.trim())}
                      >
                        Relancer la dernière instruction
                      </Button>
                      <span className="text-[11px] text-subtle">
                        Le même texte sera de nouveau soumis à l&apos;agent.
                      </span>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {linkedRequests.length > 0 ? (
          <details className="rounded-2xl border border-line bg-surface-muted/50">
            <summary className="no-marker flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-xs font-semibold text-ink">
              <span className="inline-flex items-center gap-2">
                <Icon name="approvals" className="h-4 w-4 text-accent-ink" />
                Validations associées à cette conversation ({linkedRequests.length})
              </span>
              <Icon name="chevron-down" className="h-4 w-4 text-subtle" />
            </summary>
            <ul className="flex flex-col gap-2 border-t border-line/70 p-3">
              {linkedRequests.map((request) => (
                <li
                  key={request.id}
                  className="flex flex-col gap-1.5 rounded-xl border border-line/70 bg-surface p-3 text-xs shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{request.title}</span>
                    <Badge
                      tone={
                        request.status === "pending"
                          ? "warning"
                          : request.status === "approved"
                            ? "success"
                            : "danger"
                      }
                      dot
                    >
                      {request.status === "pending"
                        ? "En attente"
                        : request.status === "approved"
                          ? "Approuvée"
                          : "Refusée"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-subtle">
                    <code className="font-mono">{request.id}</code>
                    {request.sourceFile ? ` · ${request.sourceFile}` : ""}
                  </p>
                  {request.status === "pending" && canManage && actions.decideRequest ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        size="sm"
                        loading={decidingId === request.id}
                        disabled={decidingId !== null}
                        onClick={() => decideRequest(request.id, "approved")}
                      >
                        Approuver
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        loading={decidingId === request.id}
                        disabled={decidingId !== null}
                        onClick={() => decideRequest(request.id, "refused")}
                      >
                        Refuser
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {missions.length > 0 ? (
          <details className="rounded-2xl border border-line bg-surface-muted/50">
            <summary className="no-marker flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-xs font-semibold text-ink">
              <span className="inline-flex items-center gap-2">
                <Icon name="missions" className="h-4 w-4 text-brand-ink" />
                Missions synchronisées ({missions.length})
              </span>
              <Icon name="chevron-down" className="h-4 w-4 text-subtle" />
            </summary>
            <ul className="flex flex-col gap-1.5 border-t border-line/70 p-3">
              {missions.slice(0, 8).map((mission) => (
                <li
                  key={mission.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-xs shadow-xs"
                >
                  <span className="min-w-0 truncate text-ink">{mission.title}</span>
                  {mission.status ? <Badge tone="neutral">{mission.status}</Badge> : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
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
                <p className="text-xs text-subtle">
                  {permission.agentDisplayName ?? agent.displayName} ·{" "}
                  {frDateTime(permission.createdAt)}
                </p>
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
          className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3 shadow-xs sm:p-4"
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
              {draft.length}/12 000 caractères · sondage toutes les 3 s · texte uniquement (le canal
              /prompt ne transmet pas de pièces jointes). Aucune exécution N1/N2 sans votre
              approbation.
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
