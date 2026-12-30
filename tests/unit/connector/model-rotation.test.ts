import { describe, expect, it } from "vitest";
import {
  classifyProviderError,
  estimateCostUsd,
  ModelRotation,
  modelKey,
} from "../../../apps/connector/src/model-rotation";
import { OpenCodeError, type OpenCodeModelRef } from "../../../apps/connector/src/opencode-client";
import { ConnectorRunner } from "../../../apps/connector/src/runner";

const deepseekFlash: OpenCodeModelRef = { providerID: "deepseek", modelID: "deepseek-flash" };
const bigPickle: OpenCodeModelRef = { providerID: "opencode", modelID: "big-pickle" };

describe("rotation DeepSeek -> modèles gratuits", () => {
  it("classe les erreurs sans confondre auth, solde, quota, modèle et réseau", () => {
    expect(classifyProviderError({ status: 401, message: "Invalid API key" })).toBe("authentication");
    expect(classifyProviderError({ status: 402, message: "Insufficient Balance" })).toBe("insufficient_credits");
    expect(classifyProviderError({ status: 429, message: "quota exceeded" })).toBe("quota_exceeded");
    expect(classifyProviderError({ error: { type: "provider.free-limit", status: 429, message: "free usage limit" } })).toBe("free_limit");
    expect(classifyProviderError({ status: 404, message: "model not found" })).toBe("model_unavailable");
    expect(classifyProviderError({ status: 503, message: "upstream temporarily unavailable" })).toBe("provider_temporary");
    expect(classifyProviderError({ status: 0, message: "fetch failed ECONNREFUSED" })).toBe("network");
  });

  it("priorise DeepSeek Flash par défaut et V4 Pro uniquement pour une tâche complexe justifiée", () => {
    const rotation = new ModelRotation({ now: () => 1_000_000 });
    expect(rotation.status().activeModel).toBe("deepseek/deepseek-flash");
    expect(rotation.status().activeProvider).toBe("deepseek");
    expect(rotation.status().deepseek.available).toBe(true);
    expect(modelKey(rotation.select().model)).toBe("deepseek/deepseek-flash");
    for (const agentId of [
      "dg-ia",
      "direction/daf",
      "direction/cto",
      "direction/marketing",
      "operationnel/comptable",
      "operationnel/juriste-fiscaliste",
      "operationnel/graphiste-motion-designer",
    ]) {
      expect(modelKey(rotation.select({ agentId }).model)).toBe("deepseek/deepseek-flash");
    }
    expect(modelKey(rotation.select({ agentId: "dg-ia", complex: true }).model)).toBe("deepseek/deepseek-v4-pro");
    expect(modelKey(rotation.select({ agentId: "operationnel/comptable", complex: true }).model)).toBe("deepseek/deepseek-v4-pro");
  });

  it("bascule sur un modèle gratuit sur authentification refusée et revient automatiquement", () => {
    let clock = 1_000_000;
    const rotation = new ModelRotation({ now: () => clock });
    const first = rotation.select();
    expect(first.provider).toBe("deepseek");
    const failure = rotation.recordError(first.model, new OpenCodeError(401, "Authentication Fails", "authentication_error"));
    expect(failure.category).toBe("authentication");
    expect(failure.cooldownMs).toBeGreaterThan(0);

    const fallback = rotation.select({ excludeModel: modelKey(first.model) });
    expect(fallback.provider).toBe("opencode");
    expect(modelKey(fallback.model)).not.toBe(modelKey(first.model));
    expect(rotation.status().deepseek.available).toBe(false);

    clock += failure.cooldownMs + 1;
    const returned = rotation.select();
    expect(returned.provider).toBe("deepseek");
    expect(rotation.status().deepseek.available).toBe(true);
  });

  it("distingue solde insuffisant d'erreur temporaire pour la durée du repli", () => {
    const rotation = new ModelRotation({ now: () => 1_000_000 });
    const credits = rotation.recordError(deepseekFlash, { status: 402, message: "Insufficient Balance" });
    const temporary = rotation.recordError(deepseekFlash, { status: 503, message: "temporarily unavailable" });
    expect(credits.category).toBe("insufficient_credits");
    expect(temporary.category).toBe("provider_temporary");
    expect(credits.cooldownMs).toBeGreaterThan(temporary.cooldownMs);
    expect(rotation.status().totals.byCategory.insufficient_credits).toBe(1);
    expect(rotation.status().totals.byCategory.provider_temporary).toBe(1);
  });

  it("estime les dépenses sans jamais simuler le solde et déclenche une alerte de seuil", () => {
    const rotation = new ModelRotation({ now: () => 1_000_000, costAlertUsd: 0.01 });
    rotation.recordSuccess(deepseekFlash, { inputTokens: 100_000, outputTokens: 50_000 });
    expect(estimateCostUsd(deepseekFlash, 100_000, 50_000)).toBeCloseTo(0.028);
    rotation.recordSuccess({ providerID: "deepseek", modelID: "deepseek-v4-pro" }, { inputTokens: 100_000, outputTokens: 50_000 });
    const status = rotation.status();
    expect(status.totals.deepseekCalls).toBe(2);
    expect(status.totals.estimatedCostUsd).toBeGreaterThan(0.01);
    expect(status.alerts.some((a) => a.code === "cost_threshold")).toBe(true);
  });

  it("le connecteur tente DeepSeek puis bascule réellement vers un modèle gratuit", async () => {
    const sent: Array<OpenCodeModelRef | undefined> = [];
    const pushed: Array<Record<string, unknown>> = [];
    const rotation = new ModelRotation({ now: () => 1_000_000 });
    const runner = new ConnectorRunner({
      api: {
        heartbeat: async () => ({ connectorId: "c", name: "n", serverTime: "", heartbeatSeconds: 20, pollSeconds: 3, syncSeconds: 45 }),
        claimCommands: async () => [],
        completeCommand: async () => undefined,
        syncAgents: async () => undefined,
        syncRequests: async () => undefined,
        syncPermissions: async () => undefined,
        listBoundThreads: async () => [],
        watchdogStalledMissions: async () => ({ ok: true, flagged: 0 }),
        pushMessages: async (input) => { pushed.push(...input.messages); return { ok: true, ids: [] }; },
      } as never,
      opencode: {
        getActiveSessions: async () => ({}),
        listForms: async () => [],
        createSession: async () => "ses_test",
        sendPrompt: async (_sessionId, input) => {
          sent.push(input.model);
          if (input.model?.providerID === "deepseek") {
            throw new OpenCodeError(401, "Authentication Fails, api key invalid", "authentication_error");
          }
        },
      } as never,
      teamDir: "/tmp/primeo-team",
      connectorName: "test",
      version: "1.0",
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      sleep: async () => undefined,
      rotation,
    });

    const result = await (runner as unknown as { handlePrompt: (p: Record<string, unknown>) => Promise<Record<string, unknown>> }).handlePrompt({
      threadId: "11111111-1111-4111-8111-111111111111",
      agentOpenCodeId: "dg-ia",
      userMessageId: "22222222-2222-4222-8222-222222222222",
      text: "Test de rotation réelle",
    });

    expect(sent[0]).toEqual({ providerID: "deepseek", modelID: "deepseek-flash" });
    expect(sent[1]?.providerID).toBe("opencode");
    expect(result.accepted).toBe(true);
    expect(result.rotationCategory).toBe("authentication");
    expect(rotation.status().deepseek.available).toBe(false);
    expect(pushed.some((m) => String(m.status) === "error")).toBe(false);
  });
});
