import type { ToolDefinition } from "@primeo/ai-engine";
import type { AutonomyLevel, MemoryCreate } from "@primeo/shared";
import type { z } from "zod";

/** Ce qu'un outil sait de l'appel en cours. */
export interface ToolContext {
  agentId: string;
  missionId: string | null;
  conversationId: string | null;
  /** Niveau d'autorisation accordé à l'agent pour CET outil (1 autonome · 2 validation · 3 humain). */
  authorizationLevel: AutonomyLevel;
  /** Périmètre accordé à l'agent pour CET outil (domaines, jeux de données…). */
  constraints: Record<string, unknown>;
  services: ToolServices;
  /** Présent uniquement dans une salle partagée : permet de consulter un autre directeur. */
  consult?: ConsultHandler;
}

/** Question posée à un autre directeur de la salle ; la réponse revient à l'agent demandeur. */
export type ConsultHandler = (input: {
  agent: string;
  question: string;
}) => Promise<{ agent: string; answer: string }>;

/**
 * Accès au monde extérieur, injecté : les outils ne connaissent ni Supabase ni le réseau, ce qui
 * les rend testables et remplaçables.
 */
export interface ToolServices {
  queryDataset(request: {
    dataset: string;
    filters: Record<string, string>;
    limit: number;
  }): Promise<Record<string, unknown>[]>;
  readFileText(
    fileId: string,
    maxChars: number,
  ): Promise<{ name: string; text: string; truncated: boolean } | null>;
  createMission(input: {
    agentId: string;
    title: string;
    description: string | null;
    priority: "low" | "normal" | "high" | "critical";
    dueAt: string | null;
  }): Promise<{ id: string; reference: string | null }>;
  saveMemory(agentId: string, input: MemoryCreate): Promise<{ id: string }>;
  /** Notifie le PDG (centre de notifications). Absent : l'outil renvoie une erreur claire. */
  sendNotification?(input: {
    agentId: string;
    title: string;
    body: string;
    severity: "info" | "warning" | "critical";
    missionId: string | null;
  }): Promise<{ recipients: number }>;
  /** Publie un rapport dans la bibliothèque. */
  publishReport?(input: {
    agentId: string;
    title: string;
    summary: string;
    content: string;
    reportType:
      | "daily"
      | "weekly"
      | "monthly"
      | "financial"
      | "commercial"
      | "marketing"
      | "operational"
      | "ad_hoc";
    missionId: string | null;
  }): Promise<{ id: string }>;
  /** Lecture HTTPS (GET) d'une API externe ; la politique de domaines est déjà vérifiée. */
  httpGet?(request: {
    url: string;
    maxChars: number;
  }): Promise<{ status: number; contentType: string | null; body: string; truncated: boolean }>;
  requestApproval(input: {
    agentId: string;
    missionId: string | null;
    capability: string;
    level: AutonomyLevel;
    title: string;
    summary: string;
    rationale: string | null;
    proposedAction: Record<string, unknown>;
  }): Promise<{ id: string }>;
}

/**
 * Contrat d'un outil : nom, description, entrée et sortie décrites par des schémas (la sortie est
 * vérifiée à chaque appel), effet (lecture ou écriture) et capacité de gouvernance associée.
 */
export interface AgentTool<I = unknown, O = unknown> {
  /** Nom exposé au modèle (lettres, chiffres, tirets bas). */
  name: string;
  /** Capacité (`capabilities.slug`) qu'il faut avoir reçue pour utiliser l'outil. */
  capability: string;
  title: string;
  description: string;
  /** `write` : modifie des données — soumis à validation si l'autonomie de l'agent l'exige. */
  effect: "read" | "write";
  /** `room` : outil proposé seulement dans une salle partagée (mission, groupe, réunion). */
  scope?: "room";
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  /**
   * Pour un outil `write` soumis à validation : ce qui sera présenté au PDG.
   * Par défaut, le titre de l'outil et ses paramètres.
   */
  describeProposal?: (input: I) => { title: string; summary: string };
  execute(input: I, context: ToolContext): Promise<O>;
}

export type ToolOutcome =
  | { status: "ok"; tool: string; output: unknown; summary: string }
  | { status: "error"; tool: string; message: string; summary: string }
  | { status: "denied"; tool: string; message: string; summary: string }
  | {
      status: "pending_approval";
      tool: string;
      approvalId: string;
      message: string;
      summary: string;
    };

export interface ToolDescriptorData {
  name: string;
  capability: string;
  title: string;
  description: string;
  effect: "read" | "write";
  inputSchema: ToolDefinition["inputSchema"];
  outputSchema: ToolDefinition["inputSchema"];
}
