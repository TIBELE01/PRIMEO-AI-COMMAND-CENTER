import type { ConnectorCommand } from "@primeo/shared";
import {
  ApiError,
  type BoundThread,
  type PrimeoApiClient,
  type PushMessageInput,
  type SyncPermissionInput,
} from "./api-client";
import {
  freeLimitInfo,
  OPENCODE_FREE_FALLBACK_MODELS,
  OpenCodeError,
  type OpenCodeErrorInfo,
  type OpenCodeAssistantMessage,
  type OpenCodeClient,
  type OpenCodeForm,
  type OpenCodeIdleMessage,
  type OpenCodeMessage,
  type OpenCodeModelRef,
  type OpenCodePermissionReply,
  type OpenCodePermissionRequest,
  type OpenCodeSessionInfo,
} from "./opencode-client";
import {
  classifyProviderError,
  ModelRotation,
  modelKey,
  type ErrorLike,
  type ProviderCategory,
  type RotationStatus,
} from "./model-rotation";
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
  rotation?: ModelRotation;
  sleep?: (ms: number) => Promise<void>;
}

interface TrackerState {
  token: symbol;
  generation: number;
}

const FINAL_FINISHES = new Set(["stop", "length", "error", "content-filter", "unknown"]);

/** Session de l'assistant qui pilote cette mission : ne jamais l'interrompre ni annuler ses forms. */
export const PROTECTED_OPENCODE_SESSION_ID = "ses_d69fff54affebOMAsphA9f34jh";
const MAX_FREE_LIMIT_RETRIES = 2;
const WAITING_FOR_SUBAGENT =
  /j'attends (?:sa|leur|votre) réponse|en attente (?:de|du|des) (?:sa|leur|votre|retour|résultat)|je vous rends|je reviens vers vous|dès (?:le|leur|son) retour|une fois (?:les|le|la|leur)[^.]{0,80}(?:terminé|terminés|terminée)/i;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

export function errorOfAssistant(message: OpenCodeAssistantMessage | OpenCodeIdleMessage): {
  type: string;
  message: string;
  status: number | null;
  retryAfterMs: number | null;
} | null {
  const error = message.error;
  if (error) {
    const retryAfterMs =
      typeof error.retryAfterMs === "number" && error.retryAfterMs > 0 ? error.retryAfterMs : null;
    return {
      type: typeof error.type === "string" ? error.type : "provider_error",
      message:
        typeof error.message === "string" && error.message.trim().length > 0
          ? error.message
          : "Erreur du fournisseur.",
      status: typeof error.status === "number" ? error.status : null,
      retryAfterMs,
    };
  }
  if (message.type === "assistant" && message.finish === "error") {
    return {
      type: "provider_error",
      message: "Erreur du fournisseur d'IA.",
      status: null,
      retryAfterMs: null,
    };
  }
  if (message.type === "idle" && message.outcome === "failed") {
    return {
      type: "idle_failed",
      message: "Le tour de l'agent s'est terminé en échec sans réponse exploitable.",
      status: null,
      retryAfterMs: null,
    };
  }
  return null;
}

function metadataForAssistant(message: OpenCodeAssistantMessage): Record<string, unknown> {
  const error = errorOfAssistant(message);
  return {
    finish: message.finish ?? null,
    error,
    ...(error?.retryAfterMs
      ? { quotaUntil: new Date(Date.now() + error.retryAfterMs).toISOString() }
      : {}),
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
  // Une erreur n'est jamais remontée avec un contenu vide : la cause reste lisible dans l'UI.
  const visibleText =
    text || (status === "error" && error ? `Erreur de l'agent IA : ${error.message}` : "");
  return {
    id: message.id,
    text: visibleText,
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
  private lastQuotaUntil: string | null = null;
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
  readonly rotation: ModelRotation;

  constructor(private readonly options: ConnectorRunnerOptions) {
    this.logger = options.logger;
    this.sleep = options.sleep ?? defaultSleep;
    this.heartbeatMs = (options.heartbeatSeconds ?? 20) * 1000;
    this.pollMs = (options.pollSeconds ?? 3) * 1000;
    this.syncMs = (options.syncSeconds ?? 45) * 1000;
    this.permissionMs = (options.permissionSeconds ?? 10) * 1000;
    this.trackerPollMs = options.trackerPollMs ?? 2000;
    this.trackerTimeoutMs = options.trackerTimeoutMs ?? 15 * 60_000;
    this.rotation = options.rotation ?? new ModelRotation({
      enabled: process.env.PRIMEO_DEEPSEEK_ENABLED !== "false",
      providerID: process.env.PRIMEO_DEEPSEEK_PROVIDER || "deepseek",
      modelID: process.env.PRIMEO_DEEPSEEK_MODEL || "deepseek-flash",
      complexModelID: process.env.PRIMEO_DEEPSEEK_COMPLEX_MODEL || "deepseek-v4-pro",
      costAlertUsd: Number(process.env.PRIMEO_SPEND_ALERT_USD || 5),
    });
  }

  rotationStatus(): RotationStatus {
    return this.rotation.status();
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
      const [active, forms] = await Promise.all([
        this.options.opencode.getActiveSessions().catch(() => ({})),
        this.options.opencode.listForms().catch(() => []),
      ]);
      await this.options.api.heartbeat({
        version: this.options.version,
        metadata: {
          host: this.options.host ?? "termux",
          teamDirName: this.options.teamDir.split("/").filter(Boolean).pop() ?? "primeo-ai-team",
          activeSessions: Object.keys(active),
          blockedForms: forms.filter(
            (form) => (form.sessionID ?? form.sessionId) !== PROTECTED_OPENCODE_SESSION_ID,
          ).length,
          ...(this.lastQuotaUntil ? { quotaUntil: this.lastQuotaUntil } : {}),
          modelRotation: this.rotationSummary(),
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
    const requested = modelRefOf(payload.model);
    const choice = requested
      ? { model: requested, provider: requested.providerID === "deepseek" ? ("deepseek" as const) : ("opencode" as const), tier: "primary" as const, reason: "modèle explicitement demandé" }
      : this.rotation.select({ agentId: agentOpenCodeId });
    const model = choice.model;
    const missionMetadata: Record<string, unknown> = {
      ...(typeof payload.missionId === "string" ? { missionId: payload.missionId } : {}),
      ...(typeof payload.missionReference === "string"
        ? { missionReference: payload.missionReference }
        : {}),
    };
    const sessionId =
      existingSessionId ??
      (await this.options.opencode.createSession({ title, agent: agentOpenCodeId }));
    const cancelledForms = await this.cancelOrphanForms(sessionId);
    const promptId = promptMessageIdForUserMessage(userMessageId);
    try {
      await this.options.opencode.sendPrompt(sessionId, {
        id: promptId,
        text,
        model,
      });
      this.rotation.recordSuccess(model, {}, { threadId });
    } catch (error) {
      const failure = this.rotation.recordError(model, error as ErrorLike, { threadId });
      this.logger.warn(
        { threadId, model: modelKey(model), category: failure.category, reason: failure.reason },
        `Rotation IA : ${failure.category} sur ${modelKey(model)}.`,
      );
      const quota = freeLimitInfo(error);
      if (quota) this.rememberQuota(quota.retryAfterMs);
      const fallback = await this.sendWithRotationFallback(
        sessionId,
        promptId,
        text,
        [modelKey(model)],
        threadId,
      );
      if (fallback) {
        this.startTracker(
          threadId,
          sessionId,
          userMessageId,
          fallback.promptId,
          text,
          fallback.model,
          cancelledForms,
          missionMetadata,
        );
        return {
          sessionId,
          promptMessageId: fallback.promptId,
          accepted: true,
          fallbackModel: fallback.model,
          rotationCategory: failure.category,
          cancelledForms,
        };
      }
      const notice = this.describeFailure(failure.category, failure.reason);
      await this.pushQuotaError(threadId, sessionId, quota ?? { retryAfterMs: failure.cooldownMs, message: notice }, missionMetadata);
      await this.pushUserStatus(threadId, userMessageId, text, "error", {
        ...missionMetadata,
        error: {
          type: failure.category,
          status: error instanceof OpenCodeError ? error.status : null,
          message: failure.reason,
          retryAfterMs: failure.cooldownMs,
        },
        connectorNotice: notice,
      });
      throw error;
    }
    // Suivi asynchrone de la réponse (le commandement est acquitté dès l'acceptation du prompt).
    this.startTracker(
      threadId,
      sessionId,
      userMessageId,
      promptId,
      text,
      model,
      cancelledForms,
      missionMetadata,
    );
    return { sessionId, promptMessageId: promptId, accepted: true, cancelledForms };
  }

  private rotationSummary(): Record<string, unknown> {
    const status = this.rotation.status();
    return {
      activeProvider: status.activeProvider,
      activeModel: status.activeModel,
      deepseekAvailable: status.deepseek.available,
      deepseekReason: status.deepseek.reason,
      deepseekCooldownRemainingMs: status.deepseek.cooldownRemainingMs,
      estimatedCostUsd: status.totals.estimatedCostUsd,
      calls: status.totals.calls,
      fallbackCalls: status.totals.fallbackCalls,
      alerts: status.alerts.slice(-3),
    };
  }

  private rememberQuota(retryAfterMs: number | null): void {
    if (retryAfterMs && retryAfterMs > 0) {
      this.lastQuotaUntil = new Date(Date.now() + retryAfterMs).toISOString();
    }
  }

  private describeFailure(category: ProviderCategory, reason: string): string {
    switch (category) {
      case "authentication":
        return "Authentification DeepSeek refusée (clé API invalide ou révoquée) : bascule sur les modèles gratuits.";
      case "insufficient_credits":
        return "Solde DeepSeek insuffisant : bascule sur les modèles gratuits.";
      case "quota_exceeded":
        return "Quota du fournisseur atteint : bascule sur les modèles gratuits.";
      case "provider_temporary":
        return "Fournisseur temporairement indisponible : bascule sur les modèles gratuits.";
      case "model_unavailable":
        return "Modèle indisponible : bascule sur un autre modèle.";
      case "network":
        return "Erreur réseau vers le fournisseur : bascule sur un autre modèle.";
      case "free_limit":
        return "Limite d'usage gratuite atteinte : bascule sur un autre modèle gratuit.";
      default:
        return `Erreur du fournisseur (${reason.slice(0, 160)}) : bascule sur un autre modèle.`;
    }
  }

  /**
   * Annule les forms `question` orphelines : l'outil question est interdit à tous les agents IA
   * et laisse une form bloquante qui fige la session. La session de l'assistant pilote est exclue.
   */
  private async cancelOrphanForms(sessionId: string): Promise<number> {
    if (sessionId === PROTECTED_OPENCODE_SESSION_ID) return 0;
    let forms: OpenCodeForm[];
    try {
      forms = await this.options.opencode.listForms();
    } catch {
      return 0;
    }
    const orphans = forms.filter((form) => (form.sessionID ?? form.sessionId) === sessionId);
    for (const form of orphans) {
      try {
        await this.options.opencode.cancelForm(
          sessionId,
          form.id,
          "[Primeo Link] Form question orpheline annulée automatiquement : l'agent formule ses questions en texte simple.",
        );
        this.logger.info({ sessionId, formId: form.id }, "Form question orpheline annulée.");
      } catch (error) {
        this.logger.warn(
          { sessionId, formId: form.id, error: describeError(error) },
          "Annulation de form impossible.",
        );
      }
    }
    return orphans.length;
  }

  /**
   * Bascule contrôlée vers un autre modèle (DeepSeek -> gratuits OpenCode, ou gratuit -> gratuit).
   * Chaque échec est classé avant toute nouvelle tentative ; au maximum 2 relances.
   */
  private async sendWithRotationFallback(
    sessionId: string,
    basePromptId: string,
    text: string,
    exclude: string[],
    threadId: string,
  ): Promise<{ promptId: string; model: OpenCodeModelRef } | null> {
    let lastRetryAfterMs: number | null = null;
    for (let attempt = 0; attempt < MAX_FREE_LIMIT_RETRIES; attempt += 1) {
      const choice = this.rotation.select({ excludeModel: exclude[exclude.length - 1] });
      if (exclude.includes(modelKey(choice.model))) {
        const nextFree = OPENCODE_FREE_FALLBACK_MODELS.find(
          (candidate) => !exclude.includes(modelKey(candidate)),
        );
        if (!nextFree) return null;
        choice.model = nextFree;
      }
      const model = choice.model;
      exclude.push(modelKey(model));
      if (attempt > 0 && lastRetryAfterMs) {
        // Backoff borné : ne jamais bloquer une commande pendant ~65 min d'un coup.
        await this.sleep(Math.min(Math.max(lastRetryAfterMs, 3_000), 45_000));
      }
      const promptId = `${basePromptId}_fb${attempt + 1}`;
      try {
        await this.options.opencode.sendPrompt(sessionId, { id: promptId, text, model });
        this.rotation.recordSuccess(model, {}, { threadId });
        return { promptId, model };
      } catch (error) {
        const failure = this.rotation.recordError(model, error as ErrorLike, { threadId });
        lastRetryAfterMs = freeLimitInfo(error)?.retryAfterMs ?? failure.cooldownMs;
        this.logger.warn(
          { threadId, model: modelKey(model), category: failure.category },
          "Relance en repli refusée.",
        );
      }
    }
    return null;
  }

  private async pushUserStatus(
    threadId: string,
    userMessageId: string,
    text: string,
    status: "done" | "error",
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await this.options.api.pushMessages({
        threadId,
        messages: [{ id: userMessageId, role: "user", content: text, status, metadata }],
      });
    } catch (error) {
      this.logger.warn(
        { threadId, userMessageId, error: describeError(error) },
        "Mise à jour du message du fondateur impossible.",
      );
    }
  }

  private async pushQuotaError(
    threadId: string,
    sessionId: string,
    quota: { retryAfterMs: number | null; message: string },
    extraMetadata: Record<string, unknown> = {},
  ): Promise<void> {
    const retryAt = quota.retryAfterMs
      ? new Date(Date.now() + quota.retryAfterMs).toISOString()
      : null;
    const detail = retryAt
      ? `Limite d'usage gratuite atteinte (HTTP 429) jusqu'à ${retryAt}.`
      : "Limite d'usage gratuite atteinte (HTTP 429), heure de fin non communiquée.";
    await this.pushSyntheticError(
      threadId,
      sessionId,
      `prl_quota_${sessionId}_${Date.now()}`,
      `${detail} Cause : ${quota.message}`,
      {
        type: "provider.free-limit",
        message: quota.message,
        status: 429,
        retryAfterMs: quota.retryAfterMs,
        quotaUntil: retryAt,
      },
      extraMetadata,
    );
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
  private startTracker(
    threadId: string,
    sessionId: string,
    userMessageId: string,
    promptId: string,
    text: string,
    model: OpenCodeModelRef | null,
    cancelledForms = 0,
    extraMetadata: Record<string, unknown> = {},
  ): void {
    const token = Symbol(sessionId);
    this.trackerGeneration += 1;
    this.trackers.set(sessionId, { token, generation: this.trackerGeneration });
    void this.trackSession(
      threadId,
      sessionId,
      userMessageId,
      promptId,
      text,
      model,
      cancelledForms,
      extraMetadata,
      token,
    ).catch((error) => {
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
    userMessageId: string,
    originalText: string,
    initialPromptId: string,
    initialModel: OpenCodeModelRef | null,
    cancelledForms: number,
    extraMetadata: Record<string, unknown>,
    token: symbol,
  ): Promise<void> {
    const startedAt = Date.now();
    const deadline = startedAt + this.trackerTimeoutMs;
    let activePromptId = initialPromptId;
    const activeText = originalText;
    let activeModel = initialModel;
    let formCancellations = cancelledForms;
    let lastFormCheck = startedAt;
    let retries = 0;
    let nextRetryAt = 0;
    let quotaAnnounced = false;
    let lastSignature = "";
    let inactiveStreak = 0;
    let lastAssistant: OpenCodeAssistantMessage | null = null;
    let timeoutAnnounced = false;
    let waitingSince: number | null = null;
    let finished = false;

    const markUserDone = async (status: "done" | "error") => {
      await this.pushUserStatus(threadId, userMessageId, originalText, status, {
        ...extraMetadata,
        cancelledForms: formCancellations,
      });
    };
    const finish = async (status: "done" | "error" = "done"): Promise<void> => {
      if (finished) return;
      finished = true;
      await markUserDone(status);
    };

    try {
      for (;;) {
        if (!this.isCurrentTracker(sessionId, token)) return;
        let messages: OpenCodeMessage[];
        let active: Record<string, unknown>;
        let permissions: OpenCodePermissionRequest[];
        let children: OpenCodeSessionInfo[];
        try {
          [messages, active, permissions, children] = await Promise.all([
            this.options.opencode.getMessages(sessionId, 120),
            this.options.opencode.getActiveSessions(),
            this.options.opencode.listPermissions(),
            this.options.opencode.listSessions({ parentID: sessionId, limit: 50 }).catch(() => []),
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

        const pendingForSession = permissions.filter(
          (permission) => permission.sessionID === sessionId,
        );
        const hasPendingPermission = pendingForSession.length > 0;
        const activeChildren = children.filter(
          (child) =>
            child.id !== PROTECTED_OPENCODE_SESSION_ID &&
            child.outcome !== "succeeded" &&
            child.outcome !== "failed" &&
            (Boolean(active[child.id]) ||
              ((child.time?.busy ?? 0) > (child.time?.idle ?? 0) && (child.time?.busy ?? 0) > 0)),
        );
        const chainPending = activeChildren.length > 0;
        const isActive = Boolean(active[sessionId]) || chainPending;

        if (!isActive && !hasPendingPermission && Date.now() - lastFormCheck > 15_000) {
          lastFormCheck = Date.now();
          formCancellations += await this.cancelOrphanForms(sessionId);
        }

        const timeOf = (message: OpenCodeMessage): number => {
          const created = (message as { time?: { created?: number } }).time?.created;
          return typeof created === "number" ? created : 0;
        };
        const userPrompt = messages.find(
          (message): message is OpenCodeMessage & { type: "user" } =>
            message.type === "user" && message.id === activePromptId,
        );
        const cutoff = userPrompt ? timeOf(userPrompt) - 1000 : startedAt - 10_000;
        const sincePrompt = <T extends OpenCodeMessage>(message: T): boolean =>
          timeOf(message) >= cutoff;
        const assistants = messages
          .filter((message): message is OpenCodeAssistantMessage => message.type === "assistant")
          .filter(sincePrompt);
        const idles = messages
          .filter((message): message is OpenCodeIdleMessage => message.type === "idle")
          .filter(sincePrompt);
        const latest = assistants.at(-1) ?? null;
        const latestIdle = idles.at(-1) ?? null;
        if (latest) lastAssistant = latest;

        const idleError = latestIdle ? errorOfAssistant(latestIdle) : null;
        const assistantError = latest ? errorOfAssistant(latest) : null;
        const quota =
          (latest?.error ? freeLimitInfo({ error: latest.error }) : null) ??
          (latestIdle?.error ? freeLimitInfo({ error: latestIdle.error }) : null);
        const hasSuccessText = assistants.some((message) => assistantTextOf(message).length > 0);

        // Erreur fournisseur / limite gratuite : bascule bornée et classée, sans boucle serrée.
        const observedError = latest?.error ?? latestIdle?.error ?? null;
        const errorCategory = observedError
          ? classifyProviderError({ error: observedError as OpenCodeErrorInfo })
          : null;
        if (observedError && activeModel) {
          this.rotation.recordError(activeModel, { error: observedError as OpenCodeErrorInfo }, { threadId });
        }
        const retryable =
          quota !== null ||
          errorCategory === "provider_temporary" ||
          errorCategory === "network" ||
          errorCategory === "model_unavailable";
        if (retryable && !hasSuccessText && !chainPending) {
          if (quota) this.rememberQuota(quota.retryAfterMs);
          if (retries < MAX_FREE_LIMIT_RETRIES && Date.now() >= nextRetryAt) {
            retries += 1;
            const choice = this.rotation.select({
              excludeModel: activeModel ? modelKey(activeModel) : undefined,
            });
            const fallback = choice.model;
            const retryPromptId = `${activePromptId}_r${retries}`;
            try {
              await this.options.opencode.sendPrompt(sessionId, {
                id: retryPromptId,
                text: activeText,
                model: fallback,
              });
              this.rotation.recordSuccess(fallback, {}, { threadId });
              activePromptId = retryPromptId;
              activeModel = fallback;
              lastSignature = "";
              inactiveStreak = 0;
              this.logger.info(
                { sessionId, retry: retries, model: fallback.modelID, category: errorCategory },
                "Relance automatique sur un autre modèle après erreur fournisseur.",
              );
              await this.sleep(this.trackerPollMs);
              continue;
            } catch (retryError) {
              const nextQuota = freeLimitInfo(retryError);
              if (nextQuota) {
                this.rememberQuota(nextQuota.retryAfterMs);
                nextRetryAt =
                  Date.now() + Math.min(Math.max(nextQuota.retryAfterMs ?? 5000, 5000), 45_000);
              } else {
                nextRetryAt = Date.now() + 10_000;
              }
              if (retries >= MAX_FREE_LIMIT_RETRIES) {
                await this.pushQuotaError(
                  threadId,
                  sessionId,
                  quota ?? { retryAfterMs: 30_000, message: this.describeFailure(errorCategory ?? "unknown", "") },
                  extraMetadata,
                );
                await finish("error");
                return;
              }
              await this.sleep(this.trackerPollMs);
              continue;
            }
          }
          if (retries >= MAX_FREE_LIMIT_RETRIES && !quotaAnnounced) {
            quotaAnnounced = true;
            await this.pushQuotaError(
              threadId,
              sessionId,
              quota ?? { retryAfterMs: 30_000, message: this.describeFailure(errorCategory ?? "unknown", "") },
              extraMetadata,
            );
            await finish("error");
            return;
          }
        }

        if (latest) {
          const outcome = outcomeForAssistant(latest, {
            isActive: Boolean(active[sessionId]),
            hasPendingPermission,
            inactiveStreak,
          });
          const shouldPush = outcome.text.length > 0;
          if (shouldPush) {
            const metadata = {
              ...outcome.metadata,
              ...extraMetadata,
              ...(formCancellations > 0 ? { cancelledForms: formCancellations } : {}),
            };
            const signature = `${outcome.id}|${outcome.status}|${outcome.text.length}|${outcome.text}|${JSON.stringify(metadata)}`;
            if (signature !== lastSignature) {
              const push: PushMessageInput = {
                opencodeMessageId: outcome.id,
                role: "assistant",
                content: outcome.text,
                status: outcome.status,
                metadata,
              };
              await this.options.api.pushMessages({
                threadId,
                sessionId,
                messages: [push],
              });
              lastSignature = signature;
            }
          }
          if (outcome.status === "error" && !quota && !quotaAnnounced && !chainPending) {
            quotaAnnounced = true;
            const reason = assistantError ?? idleError;
            await this.pushSyntheticError(
              threadId,
              sessionId,
              `prl_error_${latest.id}`,
              `Erreur de l'agent IA : ${reason?.message ?? "cause non communiquée par OpenCode."}`,
              reason ?? undefined,
              extraMetadata,
            );
            await finish("error");
            return;
          }
          // Ne jamais conclure au premier « stop » si des sous-agents tournent ou si la
          // synthèse finale n'a pas encore été produite après un message « j'attends sa réponse ».
          const waiting = WAITING_FOR_SUBAGENT.test(assistantTextOf(latest));
          if (outcome.terminal && !chainPending) {
            if (waiting) {
              waitingSince ??= Date.now();
              if (Date.now() - waitingSince > 60_000) {
                await this.pushSyntheticError(
                  threadId,
                  sessionId,
                  `prl_chain_${sessionId}`,
                  "Les sous-agents ont terminé mais l'agent n'a pas produit de synthèse finale dans le délai imparti ; une relance contrôlée est nécessaire.",
                  { type: "chain_incomplete", status: null },
                  extraMetadata,
                );
                await finish("error");
                return;
              }
            } else {
              await finish("done");
              return;
            }
          }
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
              "L'agent n'a pas produit de réponse (session OpenCode inactive, aucune permission en attente).",
              { type: "connector_timeout", status: null },
              extraMetadata,
            );
            await finish("error");
            return;
          }
        }

        if (latestIdle?.outcome === "failed" && idleError && !chainPending && !quota) {
          await this.pushSyntheticError(
            threadId,
            sessionId,
            `prl_idle_failed_${latestIdle.id}`,
            `Le tour OpenCode a échoué : ${idleError.message}`,
            idleError,
            extraMetadata,
          );
          await finish("error");
          return;
        }
        if (
          latestIdle?.outcome === "succeeded" &&
          !chainPending &&
          !active[sessionId] &&
          !hasPendingPermission &&
          latest &&
          !WAITING_FOR_SUBAGENT.test(assistantTextOf(latest))
        ) {
          await finish("done");
          return;
        }

        if (Date.now() >= deadline) {
          if (!timeoutAnnounced) {
            timeoutAnnounced = true;
            await this.pushTimeoutNotice(threadId, sessionId, lastAssistant, lastSignature);
          }
          await finish("error");
          return;
        }
        await this.sleep(this.trackerPollMs);
      }
      if (lastAssistant && !timeoutAnnounced && Date.now() >= deadline) {
        await this.pushTimeoutNotice(threadId, sessionId, lastAssistant, lastSignature);
      }
      await finish("error");
    } finally {
      if (this.isCurrentTracker(sessionId, token)) this.trackers.delete(sessionId);
    }
  }

  private async pushSyntheticError(
    threadId: string,
    sessionId: string,
    opencodeMessageId: string,
    message: string,
    errorInfo?: {
      type: string;
      message?: string;
      status: number | null;
      retryAfterMs?: number | null;
      quotaUntil?: string | null;
    },
    extraMetadata: Record<string, unknown> = {},
  ): Promise<void> {
    const error = {
      ...(errorInfo ?? { type: "connector_timeout", status: null }),
      message: errorInfo?.message || message,
    };
    const text = message.trim().length > 0 ? message : `Erreur : ${error.message}`;
    try {
      await this.options.api.pushMessages({
        threadId,
        sessionId,
        messages: [
          {
            opencodeMessageId,
            role: "assistant",
            content: text,
            status: "error",
            metadata: {
              finish: "error",
              error,
              ...(error.quotaUntil ? { quotaUntil: error.quotaUntil } : {}),
              ...extraMetadata,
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

    const cancelledForms = await this.cancelAllOrphanForms();
    if (cancelledForms > 0) {
      this.logger.info({ cancelledForms }, "Forms question orphelines annulées lors de la sync.");
    }

    const threads = await this.refreshBoundThreads(permissions).catch((error) => {
      this.logger.debug?.(
        { error: describeError(error) },
        "Rafraîchissement des conversations ignoré.",
      );
      return 0;
    });
    await this.options.api.watchdogMissions().catch((error) => {
      this.logger.debug?.({ error: describeError(error) }, "Watchdog des missions ignoré.");
    });
    return {
      agents: agents.length,
      requests: scan.requests.length,
      permissions: permissionsCount,
      threads,
    };
  }

  /** Annule à l'échelle de l'équipe toute form `question` orpheline (hors session protégée). */
  private async cancelAllOrphanForms(): Promise<number> {
    let forms: OpenCodeForm[];
    try {
      forms = await this.options.opencode.listForms();
    } catch {
      return 0;
    }
    let cancelled = 0;
    for (const form of forms) {
      const session = form.sessionID ?? form.sessionId;
      if (!session || session === PROTECTED_OPENCODE_SESSION_ID) continue;
      try {
        await this.options.opencode.cancelForm(
          session,
          form.id,
          "[Primeo Link] Form question orpheline annulée automatiquement : l'agent formule ses questions en texte simple.",
        );
        cancelled += 1;
      } catch (error) {
        this.logger.debug?.(
          { session, formId: form.id, error: describeError(error) },
          "Annulation de form globale impossible.",
        );
      }
    }
    return cancelled;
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
        messages = await this.options.opencode.getMessages(thread.sessionId, 120);
      } catch (error) {
        this.logger.debug?.(
          { threadId: thread.threadId, error: describeError(error) },
          "Conversation non relue.",
        );
        continue;
      }
      const cancelledForms = await this.cancelOrphanForms(thread.sessionId);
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
        if (!outcome.text) return;
        batch.push({
          opencodeMessageId: outcome.id,
          role: "assistant",
          content: outcome.text,
          status: outcome.status,
          metadata: {
            ...outcome.metadata,
            ...(cancelledForms > 0 ? { cancelledForms } : {}),
          },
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

function modelRefOf(value: unknown): OpenCodeModelRef | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const providerID = typeof record.providerID === "string" ? record.providerID : "opencode";
  const modelID = typeof record.modelID === "string" ? record.modelID : null;
  if (!modelID) return null;
  // DeepSeek API (décision volontaire du Fondateur) et repli gratuit `opencode`.
  if (providerID === "deepseek" && /^[a-z0-9._-]{2,80}$/.test(modelID)) {
    return { providerID, modelID };
  }
  if (providerID === "opencode") {
    const allowed = new Set(OPENCODE_FREE_FALLBACK_MODELS.map((model) => model.modelID));
    return allowed.has(modelID) ? { providerID, modelID } : null;
  }
  return null;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError || error instanceof OpenCodeError) {
    return `${error.name} (${error.status}) : ${error.message}`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
