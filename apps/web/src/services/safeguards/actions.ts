"use server";

import {
  killSwitchActivateSchema,
  killSwitchReleaseSchema,
  outputRuleIdSchema,
  outputRuleWriteSchema,
  quotaWriteSchema,
  secretParamsSchema,
  secretWriteSchema,
  type KillSwitchActivate,
  type KillSwitchActivationResult,
  type KillSwitchStatus,
  type OutputCheckResult,
  type OutputRuleWrite,
  type OutputRules,
  type OutputValidationList,
  type QuotaOverview,
  type QuotaWrite,
  type SecretList,
  type SecretRotationResult,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction, type ActionResult } from "@/services/api/action-result";
import * as api from "./api";

const invalid = (message: string): ActionResult<never> => ({ ok: false, message });
const firstIssue = (error: z.ZodError): ActionResult<never> => ({
  ok: false,
  message: error.issues[0]?.message ?? "Informations invalides.",
});

// ------------------------------------------------------------------ Arrêt d'urgence
export async function refreshKillSwitchAction(): Promise<ActionResult<KillSwitchStatus>> {
  return runAction("safeguards", "Actualisation impossible.", () => api.fetchKillSwitch());
}

export async function activateKillSwitchAction(
  input: KillSwitchActivate,
): Promise<ActionResult<KillSwitchActivationResult>> {
  const parsed = killSwitchActivateSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("safeguards", "Impossible d'activer l'arrêt d'urgence.", () =>
    api.activateKillSwitch(parsed.data),
  );
  if (result.ok) revalidatePath("/safeguards");
  return result;
}

export async function releaseKillSwitchAction(
  id: string,
  reason: string,
): Promise<ActionResult<{ ok: true }>> {
  if (!z.uuid().safeParse(id).success) return invalid("Arrêt invalide.");
  const parsed = killSwitchReleaseSchema.safeParse({ reason });
  if (!parsed.success) return firstIssue(parsed.error);
  const result = await runAction("safeguards", "Impossible de lever l'arrêt d'urgence.", () =>
    api.releaseKillSwitch(id, parsed.data.reason),
  );
  if (result.ok) revalidatePath("/safeguards");
  return result;
}

// ------------------------------------------------------------------ Quotas
export async function refreshQuotasAction(): Promise<ActionResult<QuotaOverview>> {
  return runAction("safeguards", "Actualisation impossible.", () => api.fetchQuotas());
}

export async function saveQuotaAction(
  agentId: string | null,
  input: QuotaWrite,
): Promise<ActionResult<{ ok: true }>> {
  if (agentId !== null && !z.uuid().safeParse(agentId).success) return invalid("Agent invalide.");
  const parsed = quotaWriteSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction("safeguards", "Impossible d'enregistrer les quotas.", () =>
    agentId === null
      ? api.saveQuotaDefaults(parsed.data)
      : api.saveAgentQuota(agentId, parsed.data),
  );
}

// ------------------------------------------------------------------ Contrôle des sorties
export async function refreshOutputRulesAction(): Promise<ActionResult<OutputRules>> {
  return runAction("safeguards", "Actualisation impossible.", () => api.fetchOutputRules());
}

export async function saveOutputRuleAction(
  rule: string,
  input: OutputRuleWrite,
): Promise<ActionResult<{ ok: true }>> {
  if (!outputRuleIdSchema.safeParse(rule).success) return invalid("Règle inconnue.");
  const parsed = outputRuleWriteSchema.safeParse(input);
  if (!parsed.success) return firstIssue(parsed.error);
  return runAction("safeguards", "Impossible d'enregistrer la règle.", () =>
    api.saveOutputRule(rule, parsed.data),
  );
}

export async function checkOutputAction(text: string): Promise<ActionResult<OutputCheckResult>> {
  if (text.trim().length === 0) return invalid("Saisissez un texte à tester.");
  return runAction("safeguards", "Essai impossible.", () => api.checkOutput(text.slice(0, 20000)));
}

export async function refreshOutputValidationsAction(
  verdict?: "warn" | "block",
): Promise<ActionResult<OutputValidationList>> {
  return runAction("safeguards", "Actualisation impossible.", () =>
    api.fetchOutputValidations(verdict),
  );
}

// ------------------------------------------------------------------ Secrets
export async function refreshSecretsAction(): Promise<ActionResult<SecretList>> {
  return runAction("safeguards", "Actualisation impossible.", () => api.fetchSecrets());
}

export async function saveSecretAction(
  integration: string,
  name: string,
  value: string,
): Promise<ActionResult<{ ok: true }>> {
  const params = secretParamsSchema.safeParse({ integration, name });
  if (!params.success) return invalid("Intégration ou nom invalide (minuscules, chiffres et _).");
  const body = secretWriteSchema.safeParse({ value });
  if (!body.success) return firstIssue(body.error);
  return runAction("safeguards", "Impossible d'enregistrer le secret.", () =>
    api.saveSecret(params.data.integration, params.data.name, body.data.value),
  );
}

export async function deleteSecretAction(
  integration: string,
  name: string,
): Promise<ActionResult<{ ok: true }>> {
  const params = secretParamsSchema.safeParse({ integration, name });
  if (!params.success) return invalid("Secret invalide.");
  return runAction("safeguards", "Impossible de supprimer le secret.", () =>
    api.deleteSecret(params.data.integration, params.data.name),
  );
}

export async function rotateSecretsAction(): Promise<ActionResult<SecretRotationResult>> {
  return runAction("safeguards", "Rotation impossible.", () => api.rotateSecrets());
}
