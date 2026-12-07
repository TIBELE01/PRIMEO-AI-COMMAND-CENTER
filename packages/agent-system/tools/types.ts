import type { ToolDefinition } from "@primeo/ai-engine";
import type { AutonomyLevel, MemoryCreate, Subordinate } from "@primeo/shared";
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
    /** Recommandation de l'agent (P62) : texte, décision conseillée et origine. */
    recommendation?: string | null | undefined;
    recommendedDecision?: "approve" | "reject" | "changes" | null | undefined;
    recommendationSource?: "agent" | "simulation" | undefined;
    urgency?: "critical" | "high" | "normal" | "low" | null | undefined;
  }): Promise<{ id: string }>;
  /** Signale un blocage (escalade) : demande d'intervention humaine dans la file d'approbations. */
  raiseBlocker?(input: {
    agentId: string;
    missionId: string | null;
    kind: BlockerKind;
    title: string;
    description: string;
    question: string;
    options: string[];
    blockMission: boolean;
  }): Promise<{
    approvalId: string;
    reference: string;
    duplicate: boolean;
    missionBlocked: boolean;
  }>;
  /** Remonte une alerte (anomalie, événement, dérive, risque) au centre d'alertes du PDG. */
  raiseAlert?(input: {
    agentId: string;
    severity: "info" | "warning" | "critical";
    category: "anomaly" | "event" | "drift" | "risk";
    title: string;
    description: string;
    missionId: string | null;
    dedupeKey: string | null;
  }): Promise<{ id: string; reference: string; created: boolean }>;
  /** Recherche dans la mémoire longue durée (conversations, missions, décisions, documents). */
  searchKnowledge?(input: {
    agentId: string;
    query: string;
    limit: number;
    types?: string[] | undefined;
  }): Promise<KnowledgeHit[]>;
  /** Échange structuré avec le coordinateur ou un contributeur de la mission. */
  postMissionExchange?(input: {
    agentId: string;
    missionId: string;
    kind: ExchangeKind;
    toAgent: string | null;
    subject: string;
    content: string;
    replyToId: number | null;
  }): Promise<{ id: number; remaining: number }>;
  // --- Hiérarchie : directeurs et sous-agents ----------------------------------------------
  listSubordinates?(agentId: string): Promise<Subordinate[]>;
  delegateMission?(input: {
    agentId: string;
    parentMissionId: string;
    assigneeId: string;
    title: string;
    description: string | null;
    priority: "low" | "normal" | "high" | "critical";
    dueAt: string | null;
  }): Promise<{ missionId: string; reference: string; level: number; assignee: string }>;
  submitMissionResult?(input: {
    agentId: string;
    missionId: string;
    summary: string;
    result: Record<string, unknown> | null;
  }): Promise<{ missionId: string; status: string; level: number }>;
  reviewMissionResult?(input: {
    agentId: string;
    missionId: string;
    decision: "approve" | "revise";
    note: string | null;
  }): Promise<{ missionId: string; status: string }>;
  missionReport?(input: { agentId: string; missionId: string }): Promise<Record<string, unknown>>;
  // --- Intégrations externes (P76–P77) ------------------------------------------------------
  /** Catalogue des workflows n8n activés. */
  listWorkflows?(): Promise<
    {
      slug: string;
      name: string;
      description: string;
      inputFields: { name: string; type: string; required?: boolean | undefined }[];
    }[]
  >;
  /** Met un workflow en file d'exécution (traité par le moteur de traitement, résultat différé). */
  startWorkflow?(input: {
    agentId: string;
    missionId: string | null;
    slug: string;
    input: Record<string, unknown>;
  }): Promise<{ runId: string }>;
  /** État et résultat d'une exécution de workflow demandée par cet agent. */
  getWorkflowRun?(input: { agentId: string; runId: string }): Promise<{
    status: string;
    output: unknown;
    error: string | null;
    awaitingCallback: boolean;
  } | null>;
  /** Recherche dans Zoho CRM (modules en liste blanche). */
  zohoSearch?(input: {
    module: string;
    query: string;
    limit: number;
  }): Promise<{ count: number; records: Record<string, unknown>[] }>;
  /** Factures Zoho Books (lecture seule). */
  zohoInvoices?(input: {
    status?: "sent" | "draft" | "overdue" | "paid" | "unpaid" | "partially_paid" | undefined;
    customerName?: string | undefined;
    limit: number;
  }): Promise<{ count: number; invoices: Record<string, unknown>[] }>;
  /** Création d'un enregistrement Zoho CRM (modules d'écriture en liste blanche). */
  zohoCreate?(input: { module: string; record: Record<string, unknown> }): Promise<{ id: string }>;
  /** Outils exposés par un serveur MCP (liste blanche du serveur, lecture ou action). */
  mcpListTools?(input: { server: string }): Promise<{
    server: string;
    tools: { name: string; description: string; kind: "read" | "action" }[];
  }>;
  /** Appel d'un outil MCP ; `kind` indique la catégorie attendue (vérifiée côté serveur). */
  mcpCall?(input: {
    server: string;
    tool: string;
    args: Record<string, unknown>;
    kind: "read" | "action";
  }): Promise<{ text: string; isError: boolean }>;
}

export const BLOCKER_KINDS = [
  "ambiguous",
  "uncertain",
  "out_of_scope",
  "missing_information",
  "risk",
  "conflict",
] as const;
export type BlockerKind = (typeof BLOCKER_KINDS)[number];

export const EXCHANGE_KINDS = [
  "assignment",
  "question",
  "answer",
  "report",
  "handoff",
  "decision",
] as const;
export type ExchangeKind = (typeof EXCHANGE_KINDS)[number];

export interface KnowledgeHit {
  id: number;
  sourceType: string;
  sourceId: string;
  title: string;
  content: string;
  score: number;
}

/** Résultat d'une simulation : ce que l'action ferait, sans rien modifier. */
export interface DryRunReport {
  /** Faux : l'action échouerait ou serait refusée telle quelle ; elle n'est alors pas exécutée. */
  ok: boolean;
  summary: string;
  effects: string[];
  warnings?: string[];
}

export type ToolExecutionMode = "dry_run" | "real";

export interface ToolJournalEntry {
  agentId: string;
  missionId: string | null;
  conversationId: string | null;
  tool: string;
  capability: string;
  effect: "read" | "write";
  input: unknown;
}

/**
 * Journal et limites des appels d'outils. TOUT appel passe par là : le registre refuse d'exécuter un
 * outil sans journal, et refuse l'exécution si l'ouverture du journal échoue (fermé par défaut).
 */
export interface ToolJournal {
  /** Ouvre l'exécution : applique l'interrupteur et la limite de fréquence, puis écrit la ligne de journal. */
  begin(
    entry: ToolJournalEntry & { mode: ToolExecutionMode },
  ): Promise<{ allowed: true; id: number } | { allowed: false; id: number | null; reason: string }>;
  finish(
    id: number,
    result: {
      status: "ok" | "error" | "denied" | "pending_approval" | "simulated" | "simulation_failed";
      summary: string;
      error?: string | undefined;
      durationMs: number;
      approvalId?: string | undefined;
    },
  ): Promise<void>;
  /** Appel refusé avant toute exécution (outil inconnu, non autorisé, arguments invalides, hors périmètre). */
  denied(entry: ToolJournalEntry & { status: "denied" | "error"; message: string }): Promise<void>;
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
  /**
   * Plancher de niveau de permission (P61) : même si on lui en accorde davantage, l'agent n'est jamais
   * plus autonome que cela pour cet outil (2 : validation du PDG, 3 : décision humaine motivée).
   */
  minLevel?: 1 | 2 | 3;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  /**
   * Pour un outil `write` soumis à validation : ce qui sera présenté au PDG.
   * Par défaut, le titre de l'outil et ses paramètres.
   */
  describeProposal?: (input: I) => { title: string; summary: string };
  /**
   * Simulation (dry-run) : vérifie les préconditions et décrit l'effet SANS rien modifier.
   * Obligatoire pour tout outil `write` (le registre refuse de l'enregistrer sinon) : elle est
   * exécutée systématiquement avant l'exécution réelle.
   */
  dryRun?: (input: I, context: ToolContext) => Promise<DryRunReport>;
  execute(input: I, context: ToolContext): Promise<O>;
}

export type ToolOutcome =
  | { status: "ok"; tool: string; output: unknown; summary: string }
  | { status: "error"; tool: string; message: string; summary: string }
  | { status: "denied"; tool: string; message: string; summary: string }
  | {
      status: "simulated";
      tool: string;
      report: DryRunReport;
      message: string;
      summary: string;
    }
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
