import type { ConnectorCommand } from "@primeo/shared";
import {
  ApiError,
  type BoundThread,
  type PrimeoApiClient,
  type PushMessageInput,
  type SyncPermissionInput,
} from "./api-client";
import {
  OpenCodeError,
  type OpenCodeAssistantMessage,
  type OpenCodeClient,
  type OpenCodeMessage,
  type OpenCodePermissionReply,
  type OpenCodePermissionRequest,
} from "./opencode-client";
import { mapOpenCodeAgents, scanWorkspace, writeDecisionFile } from "./workspace";

export interface ConnectorLogger {
  debug?(payload: Record<string, unknown>, message?: string): void;
  info(payload: Record<string, unknown>, message?: string): void;
  warn(payload: Record<string, unknown>, message?: string): void;
  error(payload: Record<string, unknown>, message?: string): void;
}

export interface ConnectorRunnerOptions {
  api: PrimeoApiClient;
  opencode: OpenCodeClient;
  teamDir: string;
  connectorName: string;
  version: string;
  logger: ConnectorLogger;
  host?: string;
  heartbeatSeconds?: number;
  pollSeconds?: number;
  syncSeconds?: number;
  permissionSeconds?: number;
  trackerPollMs?: number;
  trackerTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface TrackerState {
  token: symbol;
  generation: number;
}

const FINAL_FINISHES = new Set(["stop", "length", "error", "content-filter", "unknown"]);

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function sessionIdForThread(threadId: string): string {
  return `ses_prl_${threadId.replace(/[^a-zA-Z0-9]/g, "")}`;
}

export function promptMessageIdForUserMessage(userMessageId: string): string {
  return `msg_prl_${userMessageId.replace(/[^a-zA-Z0-9]/g, "")}`;
}

export function assistantTextOf(message: OpenCodeAssistantMessage): string {
  const parts = Array.isArray(message.content) ? message.content : [];
  return parts
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => (part.text as string).trim())
    .filter((text) => text.length > 0)
    .join("\n");
}

function errorOfAssistant(
  message: OpenCodeAssistantMessage,
): { type: string; message: string; status: number | null } | null {
  if (message.error) {
    return {
      type: typeof message.error.type === "string" ? message.error.type : "provider_error",
      message:
        typeof message.error.message === "string"
          ? message.error.message
          : "Erreur du fournisseur.",
      status: typeof message.error.status === "number" ? message.error.status : null,
    };
  }
  if (message.finish === "error") {
    return { type: "provider_error", message: "Erreur du fournisseur d'IA.", status: null };
  }
  return null;
}

function metadataForAssistant(message: OpenCodeAssistantMessage): Record<string, unknown> {
  const error = errorOfAssistant(message);
  return {
    finish: message.finish ?? null,
    error,
    provider: message.model?.providerID ?? null,
    model: message.model?.id ?? null,
    agent: message.agent ?? null,
  };
}

type AssistantOutcome = {
  id: string;
  text: string;
  status: "streaming" | "done" | "error";
  terminal: boolean;
  metadata: Record<string, unknown>;
};

/** Détermine l'état d'affichage d'un message assistant selon la fin, l'activité et les permissions. */
export function outcomeForAssistant(
  message: OpenCodeAssistantMessage,
  context: { isActive: boolean; hasPendingPermission: boolean; inactiveStreak: number },
): AssistantOutcome {
  const text = assistantTextOf(message);
  const error = errorOfAssistant(message);
  const finish = message.finish ?? "";
  const quiet = !context.isActive && !context.hasPendingPermission;
  const terminal = quiet && (FINAL_FINISHES.has(finish) || context.inactiveStreak >= 3);
  let status: AssistantOutcome["status"] = "streaming";
  if (terminal) status = error ? "error" : "done";
  else if (error && !text) status = "streaming";
  return {
    id: message.id,
    text,
    status,
    terminal,
    metadata: metadataForAssistant(message),
  };
}

/**
 * Boucle du connecteur Primeo Link : battement de cœur, récupération des commandes, exécution
 * sur l'API locale OpenCode, remontée des messages et synchronisation de l'espace de travail.
 */
export class ConnectorRunner {
  private readonly logger: ConnectorLogger;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timers: Array<ReturnType<typeof setInterval>> = [];
  private readonly trackers = new Map<string, TrackerState>();
  private trackerGeneration = 0;
  private lastPermissionsSignature: string | null = null;
  private polling = false;
  private syncing = false;
  private heartbeatBusy = false;
  private permissionsBusy = false;
  private running = false;

  private readonly heartbeatMs: number;
  private readonly pollMs: number;
  private readonly syncMs: number;
  private readonly permissionMs: number;
  private readonly trackerPollMs: number;
  private readonly trackerTimeoutMs: number;

  constructor(private readonly options: ConnectorRunnerOptions) {
    this.logger = options.logger;
    this.sleep = options.sleep ?? defaultSleep;
    this.heartbeatMs = (options.heartbeatSeconds ?? 20) * 1000;
    this.pollMs = (options.pollSeconds ?? 3) * 1000;
    this.syncMs = (options.syncSeconds ?? 45) * 1000;
    this.permissionMs = (options.permissionSeconds ?? 10) * 1000;
    this.trackerPollMs = options.trackerPollMs ?? 2000;
    this.trackerTimeoutMs = options.trackerTimeoutMs ?? 15 * 60_000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    // Premier cycle immédiat : présence, synchronisation et commandes en attente.
    void this.heartbeatTick();
    void this.syncTick();
    void this.permissionTick();
    void this.pollTick();
    this.timers.push(setInterval(() => void this.heartbeatTick(), this.heartbeatMs));
    this.timers.push(setInterval(() => void this.pollTick(), this.pollMs));
    this.timers.push(setInterval(() => void this.syncTick(), this.syncMs));
    this.timers.push(setInterval(() => void this.permissionTick(), this.permissionMs));
  }

  async stop(): Promise<void> {
    this.running = false;
    for (const timer of this.timers.splice(0)) clearInterval(timer);
    this.trackers.clear();
    // Laisse les requêtes en cours se terminer brièvement.
    await this.sleep(50);
  }

  // ------------------------------------------------------------------ Battement
  async heartbeatTick(): Promise<void> {
    if (this.heartbeatBusy) return;
    this.heartbeatBusy = true;
    try {
      await this.options.api.heartbeat({
        version: this.options.version,
        metadata: {
          host: this.options.host ?? "termux",
          teamDirName: this.options.teamDir.split("/").filter(Boolean).pop() ?? "primeo-ai-team",
        },
      });
    } catch (error) {
      this.logger.warn(
        { error: describeError(error) },
        "Battement de cœur Primeo Link impossible.",
      );
    } finally {
      this.heartbeatBusy = false;
    }
  }

  // ------------------------------------------------------------------ Commandes
  async pollTick(): Promise<void> {
    if (this.polling || !this.options.api) return;
    this.polling = true;
    try {
      const commands = await this.options.api.claimCommands(3);
      for (const command of commands) {
        await this.handleCommand(command);
      }
    } catch (error) {
      this.logger.warn({ error: describeError(error) }, "Récupération des commandes impossible.");
    } finally {
      this.polling = false;
    }
  }

  async handleCommand(command: ConnectorCommand): Promise<void> {
    try {
      const result = await this.executeCommand(command);
      await this.options.api.completeCommand(command.id, {
        status: "done",
        ...(result ? { result } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erreur inconnue.";
      this.logger.error(
        { commandId: command.id, kind: command.kind, error: describeError(error) },
        "Commande Primeo Link en échec.",
      );
      try {
        await this.options.api.completeCommand(command.id, {
          status: "error",
          error: message.slice(0, 4000),
        });
      } catch (completeError) {
        this.logger.warn(
          { commandId: command.id, error: describeError(completeError) },
          "Impossible de clôturer la commande en erreur.",
        );
      }
    }
  }

  private async executeCommand(
    command: ConnectorCommand,
  ): Promise<Record<string, unknown> | undefined> {
    const payload = command.payload ?? {};
    switch (command.kind) {
      case "prompt":
        return this.handlePrompt(payload);
      case "permission_reply":
        return this.handlePermissionReply(payload);
      case "interrupt":
        return this.handleInterrupt(payload);
      case "sync": {
        const counts = await this.performSync();
        return { ...counts };
      }
      case "decision_write":
        return this.handleDecisionWrite(payload);
      default: {
        const exhaustive: never = command.kind;
        throw new Error(`Type de commande inconnu : ${String(exhaustive)}`);
      }
    }
  }

  private async handlePrompt(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const threadId = requireString(payload.threadId, "threadId");
    const agentOpenCodeId = requireString(payload.agentOpenCodeId, "agentOpenCodeId");
    const userMessageId = requireString(payload.userMessageId, "userMessageId");
    const text = requireString(payload.text, "text");
    const existingSessionId =
      typeof payload.sessionId === "string" && payload.sessionId.length > 0
        ? payload.sessionId
        : null;
    const title =
      typeof payload.title === "string" && payload.title.trim().length > 0
        ? payload.title.trim()
        : "Conversation PRIMEO";
    const sessionId = existingSessionId ?? sessionIdForThread(threadId);
    if (!existingSessionId) {
      await this.options.opencode.createSession({ id: sessionId, title, agent: agentOpenCodeId });
    }
    const promptId = promptMessageIdForUserMessage(userMessageId);
    await this.options.opencode.sendPrompt(sessionId, { id: promptId, text });
    // Suivi asynchrone de la réponse (le commandement est acquitté dès l'acceptation du prompt).
    this.startTracker(threadId, sessionId, promptId);
    return { sessionId, promptMessageId: promptId, accepted: true };
  }

  private async handlePermissionReply(
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const sessionId = requireString(payload.sessionId, "sessionId");
    const requestId = requireString(payload.requestId, "requestId");
    const decision = requireString(payload.decision, "decision");
    if (decision !== "once" && decision !== "reject") {
      throw new Error(
        `Décision de permission interdite : « ${decision} » (seules « once » et « reject » sont autorisées).`,
      );
    }
    const message =
      typeof payload.message === "string" && payload.message.trim() ? payload.message.trim() : null;
    await this.options.opencode.replyPermission({
      sessionId,
      requestId,
      decision: decision as OpenCodePermissionReply,
      message,
    });
    return { requestId, decision };
  }

  private async handleInterrupt(
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const sessionId = requireString(payload.sessionId, "sessionId");
    const result = await this.options.opencode.interrupt(sessionId);
    return { sessionId, interrupted: result.interrupted };
  }

  private async handleDecisionWrite(
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const fileName = requireString(payload.fileName, "fileName");
    const content = requireString(payload.content, "content");
    const filePath = await writeDecisionFile(this.options.teamDir, fileName, content);
    this.logger.info({ filePath }, "Décision du fondateur écrite dans l'espace partagé.");
    return { filePath };
  }

  // ------------------------------------------------------------------ Suivi des réponses
  private startTracker(threadId: string, sessionId: string, promptId: string): void {
    const token = Symbol(sessionId);
    this.trackerGeneration += 1;
    this.trackers.set(sessionId, { token, generation: this.trackerGeneration });
    void this.trackSession(threadId, sessionId, promptId, token).catch((error) => {
      this.logger.warn(
        { threadId, sessionId, error: describeError(error) },
        "Suivi de session interrompu.",
      );
    });
  }

  private isCurrentTracker(sessionId: string, token: symbol): boolean {
    return this.trackers.get(sessionId)?.token === token;
  }

  private async trackSession(
    threadId: string,
    sessionId: string,
    promptId: string,
    token: symbol,
  ): Promise<void> {
    const startedAt = Date.now();
    const deadline = startedAt + this.trackerTimeoutMs;
    let lastSignature = "";
    let inactiveStreak = 0;
    let lastAssistant: OpenCodeAssistantMessage | null = null;
    let timeoutAnnounced = false;
    try {
      for (;;) {
        if (!this.isCurrentTracker(sessionId, token)) return;
        let messages: OpenCodeMessage[];
        let active: Record<string, unknown>;
        let permissions: OpenCodePermissionRequest[];
        try {
          [messages, active, permissions] = await Promise.all([
            this.options.opencode.getMessages(sessionId, 80),
            this.options.opencode.getActiveSessions(),
            this.options.opencode.listPermissions(),
          ]);
        } catch (error) {
          if (Date.now() >= deadline) break;
          this.logger.debug?.(
            { sessionId, error: describeError(error) },
            "Lecture OpenCode momentanément impossible.",
          );
          await this.sleep(this.trackerPollMs);
          continue;
        }
        if (!this.isCurrentTracker(sessionId, token)) return;

        await this.syncPermissionsIfChanged(permissions);

        const isActive = Boolean(active[sessionId]);
        const pendingForSession = permissions.filter(
          (permission) => permission.sessionID === sessionId,
        );
        const hasPendingPermission = pendingForSession.length > 0;

        const userPrompt = messages.find(
          (message): message is OpenCodeMessage & { type: "user"; time?: { created?: number } } =>
            message.type === "user" && message.id === promptId,
        );
        const promptCreatedAt = userPrompt?.time?.created ?? null;
        const assistants = messages
          .filter((message): message is OpenCodeAssistantMessage => message.type === "assistant")
          .filter((message) => {
            if (promptCreatedAt === null) return false;
            const created = message.time?.created;
            return typeof created !== "number" || created >= promptCreatedAt - 1000;
          });
        const latest = assistants.at(-1) ?? null;
        if (latest) lastAssistant = latest;

        if (latest) {
          const outcome = outcomeForAssistant(latest, {
            isActive,
            hasPendingPermission,
            inactiveStreak,
          });
          const hasError = outcome.status === "error";
          const shouldPush = outcome.text.length > 0 || hasError;
          if (shouldPush) {
            const signature = `${outcome.id}|${outcome.status}|${outcome.text.length}|${outcome.text}|${JSON.stringify(outcome.metadata)}`;
            if (signature !== lastSignature) {
              const push: PushMessageInput = {
                opencodeMessageId: outcome.id,
                role: "assistant",
                content: outcome.text,
                status: outcome.status,
                metadata: outcome.metadata,
              };
              await this.options.api.pushMessages({
                threadId,
                sessionId,
                messages: [push],
              });
              lastSignature = signature;
            }
          }
          if (outcome.terminal) return;
          if (!isActive && !hasPendingPermission) inactiveStreak += 1;
          else inactiveStreak = 0;
        } else {
          if (!isActive && !hasPendingPermission) inactiveStreak += 1;
          else inactiveStreak = 0;
          // Session inactive sans aucune réponse après 20 s : on signale une erreur lisible.
          if (
            !isActive &&
            !hasPendingPermission &&
            Date.now() - startedAt > 20_000 &&
            inactiveStreak >= 4
          ) {
            await this.pushSyntheticError(
              threadId,
              sessionId,
              `prl_idle_${sessionId}`,
              "L'agent n'a pas produit de réponse (session OpenCode inactive).",
            );
            return;
          }
        }

        if (Date.now() >= deadline) {
          if (!timeoutAnnounced) {
            timeoutAnnounced = true;
            await this.pushTimeoutNotice(threadId, sessionId, lastAssistant, lastSignature);
          }
          return;
        }
        await this.sleep(this.trackerPollMs);
      }
      if (lastAssistant && !timeoutAnnounced && Date.now() >= deadline) {
        await this.pushTimeoutNotice(threadId, sessionId, lastAssistant, lastSignature);
      }
    } finally {
      if (this.isCurrentTracker(sessionId, token)) this.trackers.delete(sessionId);
    }
  }

  private async pushSyntheticError(
    threadId: string,
    sessionId: string,
    opencodeMessageId: string,
    message: string,
  ): Promise<void> {
    try {
      await this.options.api.pushMessages({
        threadId,
        sessionId,
        messages: [
          {
            opencodeMessageId,
            role: "assistant",
            content: "",
            status: "error",
            metadata: {
              finish: "error",
              error: { type: "connector_timeout", message, status: null },
              synthetic: true,
            },
          },
        ],
      });
    } catch (error) {
      this.logger.warn({ threadId, error: describeError(error) }, "Remontée d'erreur impossible.");
    }
  }

  private async pushTimeoutNotice(
    threadId: string,
    sessionId: string,
    lastAssistant: OpenCodeAssistantMessage | null,
    lastSignature: string,
  ): Promise<void> {
    const message =
      "Délai de suivi dépassé (15 min) : la tâche peut continuer côté OpenCode, actualisez plus tard.";
    if (!lastAssistant) {
      await this.pushSyntheticError(threadId, sessionId, `prl_timeout_${sessionId}`, message);
      return;
    }
    const text = assistantTextOf(lastAssistant);
    const metadata = {
      ...metadataForAssistant(lastAssistant),
      connectorNotice: message,
    };
    const signature = `${lastAssistant.id}|timeout|${text}|${JSON.stringify(metadata)}`;
    if (signature === lastSignature) return;
    try {
      await this.options.api.pushMessages({
        threadId,
        sessionId,
        messages: [
          {
            opencodeMessageId: lastAssistant.id,
            role: "assistant",
            content: text,
            status: "error",
            metadata,
          },
        ],
      });
    } catch (error) {
      this.logger.warn(
        { threadId, error: describeError(error) },
        "Notification de délai impossible.",
      );
    }
  }

  // ------------------------------------------------------------------ Synchronisation
  private async permissionTick(): Promise<void> {
    if (this.permissionsBusy) return;
    this.permissionsBusy = true;
    try {
      const permissions = await this.options.opencode.listPermissions();
      await this.syncPermissionsIfChanged(permissions);
    } catch (error) {
      this.logger.debug?.({ error: describeError(error) }, "Permission OpenCode indisponible.");
    } finally {
      this.permissionsBusy = false;
    }
  }

  private mapPermission(permission: OpenCodePermissionRequest): SyncPermissionInput {
    return {
      requestId: permission.id,
      sessionId: permission.sessionID,
      action: permission.action,
      resources: Array.isArray(permission.resources) ? permission.resources : [],
      message: typeof permission.message === "string" ? permission.message : null,
      agentOpencodeId: null,
      metadata:
        permission.metadata && typeof permission.metadata === "object"
          ? (permission.metadata as Record<string, unknown>)
          : {},
    };
  }

  private async syncPermissionsIfChanged(permissions: OpenCodePermissionRequest[]): Promise<void> {
    const signature = JSON.stringify(
      permissions
        .map(
          (permission) =>
            `${permission.id}|${permission.action}|${permission.resources?.join(",") ?? ""}`,
        )
        .sort(),
    );
    if (signature === this.lastPermissionsSignature) return;
    try {
      await this.options.api.syncPermissions(
        permissions.map((permission) => this.mapPermission(permission)),
      );
      this.lastPermissionsSignature = signature;
    } catch (error) {
      this.logger.warn(
        { error: describeError(error) },
        "Synchronisation des permissions impossible.",
      );
    }
  }

  async syncTick(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    try {
      await this.performSync();
    } catch (error) {
      this.logger.warn({ error: describeError(error) }, "Synchronisation Primeo Link impossible.");
    } finally {
      this.syncing = false;
    }
  }

  async performSync(): Promise<{
    agents: number;
    requests: number;
    permissions: number;
    threads: number;
  }> {
    const opencode = this.options.opencode;
    const [rawAgents, mcpResult, automationResult] = await Promise.all([
      opencode.listAgents(),
      opencode.listMcpServers().catch(() => null),
      opencode.listAutomations().catch(() => null),
    ]);
    const agents = mapOpenCodeAgents(rawAgents);
    const scan = await scanWorkspace(this.options.teamDir, {
      automations: automationResult ?? [],
      mcp: mcpResult ?? [],
      now: new Date(),
    });
    await this.options.api.syncAgents({ agents, snapshot: scan.snapshot });
    await this.options.api.syncRequests(scan.requests);

    let permissionsCount = 0;
    let permissions: OpenCodePermissionRequest[] = [];
    try {
      permissions = await opencode.listPermissions();
    } catch (error) {
      this.logger.debug?.({ error: describeError(error) }, "Permissions OpenCode illisibles.");
    }
    if (permissions.length > 0 || this.lastPermissionsSignature === null) {
      await this.options.api.syncPermissions(
        permissions.map((permission) => this.mapPermission(permission)),
      );
      permissionsCount = permissions.length;
      this.lastPermissionsSignature = JSON.stringify(
        permissions
          .map(
            (permission) =>
              `${permission.id}|${permission.action}|${permission.resources?.join(",") ?? ""}`,
          )
          .sort(),
      );
    }

    const threads = await this.refreshBoundThreads(permissions).catch((error) => {
      this.logger.debug?.(
        { error: describeError(error) },
        "Rafraîchissement des conversations ignoré.",
      );
      return 0;
    });
    return {
      agents: agents.length,
      requests: scan.requests.length,
      permissions: permissionsCount,
      threads,
    };
  }

  /** Reconcilie les conversations déjà reliées à une session (reprise après redémarrage). */
  private async refreshBoundThreads(permissions: OpenCodePermissionRequest[]): Promise<number> {
    const bound: BoundThread[] = await this.options.api.listBoundThreads();
    if (bound.length === 0) return 0;
    const active = await this.options.opencode.getActiveSessions();
    const pendingSessions = new Set(permissions.map((permission) => permission.sessionID));
    let pushed = 0;
    for (const thread of bound) {
      if (this.trackers.has(thread.sessionId)) continue; // déjà suivi en temps réel
      let messages: OpenCodeMessage[];
      try {
        messages = await this.options.opencode.getMessages(thread.sessionId, 40);
      } catch (error) {
        this.logger.debug?.(
          { threadId: thread.threadId, error: describeError(error) },
          "Conversation non relue.",
        );
        continue;
      }
      const assistants = messages.filter(
        (message): message is OpenCodeAssistantMessage => message.type === "assistant",
      );
      const tail = assistants.slice(-2);
      if (tail.length === 0) continue;
      const isActive = Boolean(active[thread.sessionId]);
      const hasPendingPermission = pendingSessions.has(thread.sessionId);
      const batch: PushMessageInput[] = [];
      tail.forEach((message, index) => {
        const isLast = index === tail.length - 1;
        const outcome = outcomeForAssistant(
          message,
          isLast
            ? {
                isActive,
                hasPendingPermission,
                inactiveStreak: !isActive && !hasPendingPermission ? 3 : 0,
              }
            : { isActive: false, hasPendingPermission: false, inactiveStreak: 3 },
        );
        if (!outcome.text && !(outcome.status === "error")) return;
        batch.push({
          opencodeMessageId: outcome.id,
          role: "assistant",
          content: outcome.text,
          status: outcome.status,
          metadata: outcome.metadata,
        });
      });
      if (batch.length === 0) continue;
      await this.options.api.pushMessages({
        threadId: thread.threadId,
        sessionId: thread.sessionId,
        messages: batch,
      });
      pushed += batch.length;
    }
    return pushed;
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Champ manquant ou invalide : ${field}.`);
  }
  return value;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError || error instanceof OpenCodeError) {
    return `${error.name} (${error.status}) : ${error.message}`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
