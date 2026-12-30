/**
 * Rotation intelligente DeepSeek API -> modèles gratuits OpenCode.
 *
 * priorité 1 : DeepSeek Flash (tâches courantes), DeepSeek V4 Pro (tâches complexes)
 * priorité 2 : repli automatique sur OPENCODE_FREE_FALLBACK_MODELS
 * retour automatique : dès que la fenêtre de repli de DeepSeek expire, la
 * prochaine sélection retente DeepSeek sans intervention du Fondateur.
 *
 * Aucun solde n'est simulé : disponibilité déduite uniquement des réponses et
 * erreurs réelles de l'API. Les clés ne sont jamais lues ni journalisées ici.
 */

import {
  freeLimitInfo,
  OPENCODE_FREE_FALLBACK_MODELS,
  type OpenCodeErrorInfo,
  type OpenCodeModelRef,
} from "./opencode-client";

export type ProviderCategory =
  | "success"
  | "insufficient_credits"
  | "quota_exceeded"
  | "authentication"
  | "provider_temporary"
  | "model_unavailable"
  | "network"
  | "free_limit"
  | "unknown";

export type RotationProvider = "deepseek" | "opencode";

export interface ModelChoice {
  model: OpenCodeModelRef;
  provider: RotationProvider;
  tier: "primary" | "complex" | "fallback";
  reason: string;
}

export interface UsageRecord {
  at: string;
  provider: RotationProvider;
  model: string;
  category: ProviderCategory;
  estimatedCostUsd: number;
  inputTokens: number | null;
  outputTokens: number | null;
  reason: string | null;
  threadId?: string | undefined;
}

export interface RotationAlert {
  at: string;
  level: "warning" | "critical";
  code: "cost_threshold" | "call_burst" | "repeated_auth_error";
  message: string;
}

export interface RotationStatus {
  activeProvider: RotationProvider;
  activeModel: string;
  deepseek: {
    enabled: boolean;
    available: boolean;
    model: string;
    complexModel: string;
    reason: string;
    cooldownRemainingMs: number;
  };
  fallbackModel: string;
  totals: {
    calls: number;
    deepseekCalls: number;
    fallbackCalls: number;
    estimatedCostUsd: number;
    byCategory: Record<string, number>;
  };
  alerts: RotationAlert[];
  history: UsageRecord[];
}

export interface RotationOptions {
  enabled?: boolean;
  providerID?: string;
  modelID?: string;
  complexModelID?: string;
  complexAgents?: readonly string[];
  costAlertUsd?: number;
  burstLimit?: number;
  burstWindowMs?: number;
  now?: () => number;
  historyLimit?: number;
}

export interface ErrorLike {
  status?: number | null;
  errorType?: string | null;
  message?: string;
  retryAfterMs?: number | null;
  error?: OpenCodeErrorInfo | null;
}

export function modelKey(model: OpenCodeModelRef): string {
  return `${model.providerID ?? "opencode"}/${model.modelID ?? model.id ?? "unknown"}`;
}

/** Classe une erreur sans jamais confondre authentification, solde, quota et incident réseau. */
export function classifyProviderError(error: ErrorLike | null | undefined): ProviderCategory {
  if (!error) return "unknown";
  const info = error.error ?? null;
  const status = error.status ?? info?.status ?? null;
  const type = error.errorType ?? info?.type ?? "";
  const message = `${error.message ?? ""} ${info?.message ?? ""}`.trim();
  const lower = `${type} ${message}`.toLowerCase();

  if (
    info?.type === "provider.free-limit" ||
    type === "provider.free-limit" ||
    /provider\.free-limit|free usage limit/.test(lower)
  ) {
    return "free_limit";
  }
  if (status === 401 || /authentication|invalid credential|invalid api key|api key.*invalid|unauthorized|401/.test(lower)) {
    return "authentication";
  }
  if (
    status === 402 ||
    /insufficient balance|insufficient credit|balance.*(low|insufficient)|billing|payment required|compte.*insuffisant|crédit.*insuffisant/.test(lower)
  ) {
    return "insufficient_credits";
  }
  if (
    status === 429 ||
    /quota|too many requests|rate limit|limit reached|usage limit|credit.*exhausted|credits.*exhausted/.test(lower)
  ) {
    return "quota_exceeded";
  }
  if (status === 403) {
    return /quota|credit|balance|billing/.test(lower) ? "quota_exceeded" : "authentication";
  }
  if (status === 404 || status === 400 || /model.*(not found|unknown|unavailable|does not exist)|invalid model/.test(lower)) {
    return "model_unavailable";
  }
  if (
    (status !== null && status >= 500) ||
    /temporarily unavailable|overloaded|upstream|server error|service unavailable|bad gateway|timeout/.test(lower)
  ) {
    return "provider_temporary";
  }
  if (
    status === 0 ||
    /fetch failed|econnrefused|enotfound|etimedout|network|socket hang up|connection reset/.test(lower)
  ) {
    return "network";
  }
  return "unknown";
}

const CATEGORY_COOLDOWN_MS: Record<ProviderCategory, number> = {
  success: 0,
  authentication: 15 * 60_000,
  insufficient_credits: 30 * 60_000,
  quota_exceeded: 20 * 60_000,
  provider_temporary: 60_000,
  model_unavailable: 60 * 60_000,
  network: 30_000,
  free_limit: 5 * 60_000,
  unknown: 60_000,
};

/** Tarifs publics (USD / 1M jetons) utilisés uniquement pour une estimation, jamais comme solde réel. */
const ESTIMATED_PRICE_USD_PER_M: Record<string, { input: number; output: number }> = {
  "deepseek/deepseek-flash": { input: 0.14, output: 0.28 },
  "deepseek/deepseek-v4-flash": { input: 0.14, output: 0.28 },
  "deepseek/deepseek-v4-pro": { input: 1.74, output: 3.48 },
};

export function estimateCostUsd(
  model: OpenCodeModelRef,
  inputTokens: number | null,
  outputTokens: number | null,
): number {
  const price = ESTIMATED_PRICE_USD_PER_M[modelKey(model)];
  if (!price) return 0;
  return Number(
    (((inputTokens ?? 0) / 1_000_000) * price.input +
      ((outputTokens ?? 0) / 1_000_000) * price.output).toFixed(6),
  );
}

// Décision fondateur M-2026-000014 : DeepSeek Flash est le modèle principal
// du DG IA, des 7 directions, des opérationnels et des sous-agents. V4 Pro
// n'est utilisé que pour une tâche complexe explicitement justifiée
// (option `complex: true`), jamais par simple identité d'agent.
const DEFAULT_COMPLEX_AGENTS: string[] = [];

export class ModelRotation {
  private readonly enabled: boolean;
  private readonly deepseekProviderID: string;
  private readonly deepseekFlash: OpenCodeModelRef;
  private readonly deepseekPro: OpenCodeModelRef;
  private readonly complexAgents: Set<string>;
  private readonly costAlertUsd: number;
  private readonly burstLimit: number;
  private readonly burstWindowMs: number;
  private readonly now: () => number;
  private readonly historyLimit: number;

  private activeProvider: RotationProvider = "opencode";
  private activeModel: string = "opencode/big-pickle";
  private fallbackIndex = 0;
  private deepseekCooldownUntil = 0;
  private deepseekReason = "DeepSeek non encore testé sur cette instance";
  private readonly cooldowns = new Map<string, number>();
  private readonly history: UsageRecord[] = [];
  private readonly alerts: RotationAlert[] = [];
  private costAccumulatedUsd = 0;
  private costWindowStart = 0;
  private authErrors: number[] = [];

  constructor(options: RotationOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.deepseekProviderID = options.providerID ?? "deepseek";
    this.deepseekFlash = {
      providerID: this.deepseekProviderID,
      modelID: options.modelID ?? "deepseek-flash",
    };
    this.deepseekPro = {
      providerID: this.deepseekProviderID,
      modelID: options.complexModelID ?? "deepseek-v4-pro",
    };
    this.complexAgents = new Set(options.complexAgents ?? DEFAULT_COMPLEX_AGENTS);
    this.costAlertUsd = options.costAlertUsd ?? 5;
    this.burstLimit = options.burstLimit ?? 20;
    this.burstWindowMs = options.burstWindowMs ?? 5 * 60_000;
    this.now = options.now ?? (() => Date.now());
    this.historyLimit = options.historyLimit ?? 100;
    // État initial = modèle principal configuré (DeepSeek Flash), avant tout
    // appel réel : aucun solde n'est simulé, la disponibilité reste « non
    // encore testée » jusqu'à la première réponse ou erreur du fournisseur.
    if (this.enabled) {
      this.activeProvider = "deepseek";
      this.activeModel = modelKey(this.deepseekFlash);
    }
  }

  private freeCandidates(exclude?: string): OpenCodeModelRef[] {
    const candidates = OPENCODE_FREE_FALLBACK_MODELS.filter(
      (candidate) => !exclude || modelKey(candidate) !== exclude,
    );
    return candidates.length > 0 ? candidates : OPENCODE_FREE_FALLBACK_MODELS;
  }

  private pickFree(exclude?: string): ModelChoice {
    const candidates = this.freeCandidates(exclude);
    const now = this.now();
    const start = ((this.fallbackIndex % candidates.length) + candidates.length) % candidates.length;
    for (let offset = 0; offset < candidates.length; offset++) {
      const model = candidates[(start + offset) % candidates.length]!;
      if ((this.cooldowns.get(modelKey(model)) ?? 0) <= now) {
        this.fallbackIndex = (start + offset + 1) % candidates.length;
        return { model, provider: "opencode", tier: "fallback", reason: "repli gratuit OpenCode" };
      }
    }
    const model = candidates[start]!;
    return { model, provider: "opencode", tier: "fallback", reason: "repli gratuit (tous en repli court)" };
  }

  select(input: { agentId?: string | null; complex?: boolean; excludeModel?: string | undefined } = {}): ModelChoice {
    const now = this.now();
    const complex = input.complex === true || (input.agentId ? this.complexAgents.has(input.agentId) : false);
    const deepseek = complex ? this.deepseekPro : this.deepseekFlash;
    if (this.enabled && now >= this.deepseekCooldownUntil && modelKey(deepseek) !== input.excludeModel) {
      this.activeProvider = "deepseek";
      this.activeModel = modelKey(deepseek);
      return {
        model: deepseek,
        provider: "deepseek",
        tier: complex ? "complex" : "primary",
        reason: "DeepSeek prioritaire (retour automatique après repli)",
      };
    }
    const choice = this.pickFree(input.excludeModel);
    this.activeProvider = choice.provider;
    this.activeModel = modelKey(choice.model);
    return choice;
  }

  /** Enregistre un échec réel, classe la cause et ouvre la fenêtre de repli adaptée. */
  recordError(
    model: OpenCodeModelRef,
    error: ErrorLike | null | undefined,
    context: { threadId?: string; at?: number } = {},
  ): { category: ProviderCategory; cooldownMs: number; reason: string } {
    const now = context.at ?? this.now();
    const category = classifyProviderError(error);
    const info = error?.error ?? null;
    const rawMessage = `${error?.message ?? ""} ${info?.message ?? ""}`.trim();
    const reason = rawMessage.slice(0, 240) || category;
    const retry = freeLimitInfo(error)?.retryAfterMs ?? error?.retryAfterMs ?? null;
    const cooldownMs =
      category === "free_limit" && retry && retry > 0
        ? Math.min(retry, CATEGORY_COOLDOWN_MS.free_limit)
        : CATEGORY_COOLDOWN_MS[category];
    const key = modelKey(model);
    this.cooldowns.set(key, now + cooldownMs);
    if (model.providerID === this.deepseekProviderID) {
      this.deepseekCooldownUntil = now + cooldownMs;
      this.deepseekReason = `${category} : ${reason}`;
      if (category === "authentication") {
        this.authErrors.push(now);
        this.authErrors = this.authErrors.filter((ts) => now - ts <= 10 * 60_000);
        if (this.authErrors.length >= 3) {
          this.pushAlert(now, "critical", "repeated_auth_error", "Clé DeepSeek refusée à plusieurs reprises : vérifier la clé dans les intégrations OpenCode.");
        }
      }
    }
    this.pushRecord(now, {
      provider: model.providerID === this.deepseekProviderID ? "deepseek" : "opencode",
      model: key,
      category,
      estimatedCostUsd: 0,
      inputTokens: null,
      outputTokens: null,
      reason,
      threadId: context.threadId,
    });
    return { category, cooldownMs, reason };
  }

  recordSuccess(
    model: OpenCodeModelRef,
    usage: { inputTokens?: number | null; outputTokens?: number | null; estimatedCostUsd?: number | null } = {},
    context: { threadId?: string; at?: number } = {},
  ): void {
    const now = context.at ?? this.now();
    const key = modelKey(model);
    this.cooldowns.delete(key);
    this.activeProvider = model.providerID === this.deepseekProviderID ? "deepseek" : "opencode";
    this.activeModel = key;
    if (model.providerID === this.deepseekProviderID) {
      this.deepseekCooldownUntil = 0;
      this.deepseekReason = "DeepSeek opérationnel (réponse réelle vérifiée)";
      this.authErrors = [];
    }
    const cost =
      typeof usage.estimatedCostUsd === "number" && Number.isFinite(usage.estimatedCostUsd)
        ? Number(usage.estimatedCostUsd.toFixed(6))
        : estimateCostUsd(model, usage.inputTokens ?? null, usage.outputTokens ?? null);
    this.pushRecord(now, {
      provider: this.activeProvider,
      model: key,
      category: "success",
      estimatedCostUsd: cost,
      inputTokens: usage.inputTokens ?? null,
      outputTokens: usage.outputTokens ?? null,
      reason: null,
      threadId: context.threadId,
    });
  }

  private pushRecord(at: number, record: Omit<UsageRecord, "at">): void {
    const stamped: UsageRecord = { ...record, at: new Date(at).toISOString() };
    this.history.push(stamped);
    while (this.history.length > this.historyLimit) this.history.shift();
    if (record.category === "success") {
      this.costAccumulatedUsd += record.estimatedCostUsd;
      if (at - this.costWindowStart > 24 * 60 * 60_000) {
        this.costAccumulatedUsd = record.estimatedCostUsd;
        this.costWindowStart = at;
      }
      if (this.costAccumulatedUsd > this.costAlertUsd) {
        this.pushAlert(at, "warning", "cost_threshold", `Dépense estimée ${this.costAccumulatedUsd.toFixed(4)} USD sur 24 h (seuil ${this.costAlertUsd} USD).`);
      }
      const burst = this.history.filter((r) => r.category === "success" && at - new Date(r.at).getTime() <= this.burstWindowMs);
      if (burst.length > this.burstLimit) {
        this.pushAlert(at, "warning", "call_burst", `${burst.length} appels IA en ${Math.round(this.burstWindowMs / 60_000)} min : consommation anormale.`);
      }
    }
  }

  private pushAlert(at: number, level: "warning" | "critical", code: RotationAlert["code"], message: string): void {
    if (this.alerts.some((a) => a.code === code && a.message === message)) return;
    this.alerts.push({ at: new Date(at).toISOString(), level, code, message });
    while (this.alerts.length > 20) this.alerts.shift();
  }

  status(): RotationStatus {
    const now = this.now();
    const byCategory: Record<string, number> = {};
    let deepseekCalls = 0;
    let fallbackCalls = 0;
    let estimatedCostUsd = 0;
    for (const record of this.history) {
      byCategory[record.category] = (byCategory[record.category] ?? 0) + 1;
      if (record.category === "success") {
        if (record.provider === "deepseek") deepseekCalls++;
        else fallbackCalls++;
        estimatedCostUsd += record.estimatedCostUsd;
      }
    }
    const available = this.enabled && now >= this.deepseekCooldownUntil;
    return {
      activeProvider: this.activeProvider,
      activeModel: this.activeModel,
      deepseek: {
        enabled: this.enabled,
        available,
        model: modelKey(this.deepseekFlash),
        complexModel: modelKey(this.deepseekPro),
        reason: available ? this.deepseekReason : `En repli (${this.deepseekReason})`,
        cooldownRemainingMs: Math.max(0, this.deepseekCooldownUntil - now),
      },
      fallbackModel: modelKey(OPENCODE_FREE_FALLBACK_MODELS[0]!),
      totals: {
        calls: this.history.filter((r) => r.category === "success").length,
        deepseekCalls,
        fallbackCalls,
        estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
        byCategory,
      },
      alerts: [...this.alerts],
      history: [...this.history].reverse(),
    };
  }
}
