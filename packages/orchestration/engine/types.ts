import type { AgentSummary, OrchestrationRequest } from "@primeo/shared";

/** Journal d'un traitement : chaque étape du déroulé est consignée (consultable en direct). */
export interface TraceSink {
  info(step: string, message: string, data?: Record<string, unknown>): Promise<void>;
  warn(step: string, message: string, data?: Record<string, unknown>): Promise<void>;
  error(step: string, message: string, data?: Record<string, unknown>): Promise<void>;
}

export interface MissionView {
  id: string;
  reference: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueAt: string | null;
  /** Niveau hiérarchique (1 stratégique, 2 direction, 3 opérationnelle) ; null = mission libre. */
  level?: number | null;
  assignees: { agentId: string; role: "lead" | "contributor" | "reviewer" }[];
}

/** Un agent retenu, son rôle dans la réponse et pourquoi le moteur l'a choisi. */
export interface RoutedAgent {
  agentId: string;
  displayName: string;
  role: "lead" | "contributor" | "reviewer";
  reason: string;
}

export interface RoutingDecision {
  /** Pas d'agent : demande ignorée avec explication (ex. mission terminée). */
  agents: RoutedAgent[];
  /** Consigne donnée à l'agent (la demande reformulée en action). */
  instruction: string;
  missionId: string | null;
  skippedReason?: string;
}

export interface RoutingContext {
  agents: readonly AgentSummary[];
  mission: MissionView | null;
}

export type { OrchestrationRequest };
