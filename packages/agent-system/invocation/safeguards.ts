import { AppError } from "@primeo/shared";
import type { OutputSubject, OutputVerdict } from "../validation";

/**
 * Garde-fous d'exécution (P67/P68) : interrupteur d'urgence et quotas par agent. Consulté AVANT
 * chaque appel au modèle ; les appels d'outils sont en plus contrôlés en base (tool_begin).
 */
export interface SafeguardPort {
  check(input: {
    agentId: string;
    missionId: string | null;
    purpose: "model_call" | "tool_call";
  }): Promise<{ allowed: boolean; code?: string; message?: string }>;
}

/** Contrôle des sorties (P69) : valide, journalise les constats et renvoie le verdict. */
export interface OutputGuard {
  validate(
    subject: OutputSubject,
    context: { agentId: string | null; missionId: string | null },
  ): Promise<OutputVerdict>;
}

/** Transforme un refus de garde-fou en erreur applicative (arrêt d'urgence → forbidden, quota → rate_limited). */
export function safeguardError(verdict: { code?: string; message?: string }): AppError {
  const message = verdict.message ?? "Appel suspendu par un garde-fou de sécurité.";
  return new AppError(verdict.code === "kill_switch" ? "forbidden" : "rate_limited", message, {
    userMessage: message,
  });
}
