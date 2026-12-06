import "server-only";

import {
  killSwitchActivationResultSchema,
  killSwitchStatusSchema,
  outputCheckResultSchema,
  outputRulesSchema,
  outputValidationListSchema,
  quotaOverviewSchema,
  secretListSchema,
  secretRotationResultSchema,
  type KillSwitchActivate,
  type OutputRuleWrite,
  type QuotaWrite,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

const ok = z.object({ ok: z.literal(true) });

export const fetchKillSwitch = () => callApi("/kill-switch", { schema: killSwitchStatusSchema });
export const activateKillSwitch = (body: KillSwitchActivate) =>
  callApi("/kill-switch", { schema: killSwitchActivationResultSchema, method: "POST", body });
export const releaseKillSwitch = (id: string, reason: string) =>
  callApi(`/kill-switch/${id}/release`, { schema: ok, method: "POST", body: { reason } });

export const fetchQuotas = () => callApi("/quotas", { schema: quotaOverviewSchema });
export const saveQuotaDefaults = (body: QuotaWrite) =>
  callApi("/quotas/defaults", { schema: ok, method: "PUT", body });
export const saveAgentQuota = (agentId: string, body: QuotaWrite) =>
  callApi(`/quotas/agents/${agentId}`, { schema: ok, method: "PUT", body });

export const fetchOutputRules = () => callApi("/output-rules", { schema: outputRulesSchema });
export const saveOutputRule = (rule: string, body: OutputRuleWrite) =>
  callApi(`/output-rules/${rule}`, { schema: ok, method: "PUT", body });
export const checkOutput = (text: string) =>
  callApi("/output-rules/check", {
    schema: outputCheckResultSchema,
    method: "POST",
    body: { surface: "message", text },
  });
export const fetchOutputValidations = (verdict?: "warn" | "block") =>
  callApi("/output-validations", {
    schema: outputValidationListSchema,
    query: { limit: 30, ...(verdict ? { verdict } : {}) },
  });

export const fetchSecrets = () => callApi("/secrets", { schema: secretListSchema });
export const saveSecret = (integration: string, name: string, value: string) =>
  callApi(`/secrets/${integration}/${name}`, { schema: ok, method: "PUT", body: { value } });
export const deleteSecret = (integration: string, name: string) =>
  callApi(`/secrets/${integration}/${name}`, { schema: ok, method: "DELETE" });
export const rotateSecrets = () =>
  callApi("/secrets/rotate", { schema: secretRotationResultSchema, method: "POST" });
