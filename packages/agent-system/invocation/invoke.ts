import { safeguardError, type OutputGuard, type SafeguardPort } from "./safeguards";
import { describeBlock } from "../validation";
import {
  AIProviderError,
  describeProviderError,
  type AIEngine,
  type ChatMessage,
  type MessageAttachment,
  type ModelReference,
} from "@primeo/ai-engine";
import {
  AppError,
  type Agent,
  type AttachmentRef,
  type InvokeResult,
  type MemoryEntry,
  type ToolCallReport,
} from "@primeo/shared";
import { buildSystemPrompt, type PromptSection } from "../instructions/prompt";
import { resolveAgentModel } from "./model";
import { buildMemoryContext } from "../memory/context";
import { estimateTokens } from "../memory/tokens";
import type { ToolGrant, ToolRegistry } from "../tools/registry";
import type { ConsultHandler, KnowledgeHit, ToolJournal, ToolServices } from "../tools/types";

export interface MissionContext {
  id: string;
  reference: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  progress: number;
  dueAt: string | null;
}

export interface StoredMessage {
  id: string;
  senderType: "user" | "agent" | "system" | "integration";
  senderAgentId: string | null;
  senderName: string | null;
  content: string;
  createdAt: string;
  attachments: AttachmentRef[];
}

/** Pièce jointe chargée pour être transmise au modèle. */
export type LoadedAttachment =
  | { kind: "text"; ref: AttachmentRef; text: string; truncated: boolean }
  | { kind: "binary"; ref: AttachmentRef; attachment: MessageAttachment }
  | { kind: "unsupported"; ref: AttachmentRef };

/** Un autre directeur présent dans la salle. */
export interface RoomPeer {
  agentId: string;
  slug: string;
  displayName: string;
  title: string;
  departmentName: string | null;
}

/** Persistance de l'exécution (conversations, messages, consommation, journal d'activité). */
export interface InvocationRuntime {
  startConversation(input: {
    agentId: string;
    title: string;
    missionId: string | null;
  }): Promise<string>;
  recordMessage(input: {
    conversationId: string;
    sender: "user" | "agent";
    /** Obligatoire pour un agent ; facultatif pour le PDG (message adressé à la salle). */
    agentId?: string | undefined;
    content: string;
    metadata?: Record<string, unknown>;
    attachments?: AttachmentRef[];
    replyTo?: string | undefined;
  }): Promise<string>;
  /** Charge une pièce jointe (RLS : le fichier doit être visible du PDG). */
  loadAttachment(fileId: string): Promise<LoadedAttachment | null>;
  /** Livrable commun d'une mission : rapport publié et résumé de résultat. Renvoie l'id du rapport. */
  publishDeliverable(input: {
    agentId: string;
    missionId: string;
    title: string;
    summary: string;
    content: string;
  }): Promise<string>;
  /** Titre automatique ; ignoré si le PDG a choisi le sien. Renvoie vrai si appliqué. */
  setGeneratedTitle(conversationId: string, title: string): Promise<boolean>;
  listMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
  getMission(id: string): Promise<MissionContext | null>;
  recordUsage(input: {
    agentId: string;
    missionId: string | null;
    provider: string;
    model: string;
    /** Nature de l'appel (invocation, titre, résumé de mémoire…). */
    operation?: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    succeeded: boolean;
    errorCode?: string;
  }): Promise<void>;
  /** Journal et limites des appels d'outils (P56). */
  toolJournal(): ToolJournal;
  /** Réponses récentes du PDG aux demandes de validation et escalades de l'agent. */
  getDecisionFeedback(agentId: string, missionId: string | null): Promise<DecisionFeedback[]>;
  /** Équipe et échanges de coordination d'une mission, vus par l'agent. */
  getCoordination(missionId: string, agentId: string): Promise<CoordinationView | null>;
  recordEvent(input: {
    agentId: string;
    action: string;
    outcome: "success" | "failed" | "denied" | "pending_approval";
    entityType?: string;
    entityId?: string;
    missionId?: string | null;
    capability?: string;
    details?: Record<string, unknown>;
  }): Promise<void>;
}

/** Réponse humaine à une demande de l'agent. */
export interface DecisionFeedback {
  reference: string;
  title: string;
  status: string;
  escalation: boolean;
  question: string | null;
  comment: string | null;
  decidedAt: string;
}

export interface CoordinationView {
  team: {
    agentId: string;
    name: string;
    title: string;
    role: "lead" | "contributor" | "reviewer";
  }[];
  total: number;
  exchanges: {
    id: number;
    kind: string;
    subject: string;
    content: string;
    depth: number;
    from: { id: string; name: string };
    to: { id: string; name: string } | null;
  }[];
}

/** Mémoire longue durée (RAG) : passages pertinents pour une requête, restreints à l'agent. */
export interface KnowledgePort {
  search(input: { agentId: string; query: string; limit: number }): Promise<KnowledgeHit[]>;
}

/** Garde-fou budgétaire : refuse l'appel au modèle quand le budget mensuel est dépassé (si activé). */
export interface BudgetGuard {
  check(): Promise<{ blocked: boolean; message?: string }>;
}

export interface InvocationPorts {
  getAgent(id: string): Promise<Agent | null>;
  /** Outils autorisés de l'agent (permissions actives, non expirées). */
  getGrants(agentId: string): Promise<ToolGrant[]>;
  listMemory(agentId: string): Promise<MemoryEntry[]>;
  runtime: InvocationRuntime;
  engine: AIEngine;
  registry: ToolRegistry;
  services: ToolServices;
  knowledge?: KnowledgePort;
  budget?: BudgetGuard;
  /** Interrupteur d'urgence + quotas (P67/P68). */
  safeguards?: SafeguardPort;
  /** Contrôle des sorties (P69). */
  outputs?: OutputGuard;
}

/** Événements émis pendant l'invocation (streaming). */
export type InvokeEvent =
  | { type: "start"; conversationId: string; userMessageId: string | null }
  | { type: "delta"; text: string }
  | { type: "round"; round: number }
  | { type: "tool"; report: ToolCallReport };

export interface InvocationOptions {
  maxRounds?: number;
  historyBudgetTokens?: number;
  maxOutputTokens?: number;
  now?: Date;
  signal?: AbortSignal;
  /** Si fourni, la réponse est générée en streaming et chaque événement est transmis ici. */
  onEvent?: (event: InvokeEvent) => void;
}

/** Contexte d'une salle partagée (mission multi-directeurs, groupe, réunion, consultation). */
export interface InvocationRoom {
  kind: "mission" | "group" | "meeting" | "consult";
  /** Les autres directeurs présents (jamais l'agent lui-même). */
  peers: RoomPeer[];
  /** Consigne ajoutée au dernier tour, non enregistrée (ex. « consolide les réponses »). */
  instruction?: string;
  /** Message du PDG auquel cette réponse répond. */
  replyTo?: string;
  /** Réunion : l'agent peut répondre « PASS » pour ne pas intervenir (rien n'est enregistré). */
  allowPass?: boolean;
  /** Nature du message enregistré : `synthesis`, `deliverable`, `consultation_reply`… */
  messageKind?: string;
  /** Si présent, l'outil `consult_agent` est proposé. */
  consult?: ConsultHandler;
}

export interface InvocationRequest {
  agentId: string;
  /** Message du PDG, enregistré (conversation directe). Absent dans une salle partagée. */
  message?: string | undefined;
  conversationId?: string | undefined;
  missionId?: string | undefined;
  /** Fichiers déjà déposés à joindre au message. */
  attachmentIds?: string[] | undefined;
  room?: InvocationRoom | undefined;
  /**
   * Régénération : le dernier message du PDG (déjà enregistré) est rejoué sans en créer de nouveau.
   * Exige `conversationId`, dont l'historique actif doit se terminer par un message du PDG.
   */
  regenerate?: boolean | undefined;
}

/** Résultat étendu : durée, conversation créée, réponse ignorée (PASS). */
export interface InvocationOutcome extends Omit<InvokeResult, "messageId" | "userMessageId"> {
  /** `null` si l'agent a passé son tour (réunion). */
  messageId: string | null;
  /** `null` dans une salle : le message du PDG est enregistré par l'appelant. */
  userMessageId: string | null;
  skipped: boolean;
  conversationCreated: boolean;
}

const TOOL_RESULT_CHARS = 12_000;
const ATTACHMENT_TEXT_CHARS = 20_000;
const PASS = /^\s*PASS\b/i;
const ROOM_LABELS = {
  mission: "une mission menée avec plusieurs directeurs",
  group: "une conversation de groupe entre directeurs",
  meeting: "une réunion de direction",
  consult: "une consultation entre directeurs",
} as const;

const toolReportSummary = (tool: string, summary: string): string => `${tool} — ${summary}`;

const attachmentNote = (refs: AttachmentRef[]): string =>
  refs.length > 0
    ? `\n[Pièces jointes : ${refs.map((ref) => `${ref.name} (id ${ref.fileId})`).join(", ")} — relis-les avec read_file si utile.]`
    : "";

function roomSection(room: InvocationRoom, selfName: string): PromptSection {
  const peers = room.peers
    .map((peer) => `${peer.displayName} — ${peer.title} (slug : ${peer.slug})`)
    .join(" ; ");
  const lines = [`Tu participes à ${ROOM_LABELS[room.kind]}.`];
  if (room.kind === "consult") {
    lines.push(
      "Un collègue te pose une question. Réponds de façon concise, avec ce qui relève de TON périmètre.",
      "Si l'information est hors de ton périmètre ou confidentielle, réponds « REFUS : » suivi de la raison.",
    );
  } else {
    lines.push(
      `Participants : le PDG, toi (${selfName})${peers ? `, ${peers}` : ""}.`,
      "Les messages de tes collègues sont précédés de leur nom entre crochets, ceux du PDG de « [PDG] ». N'écris jamais ce préfixe toi-même.",
    );
    if (room.kind === "mission") {
      lines.push(
        "Chaque directeur répond à la demande du PDG selon son propre périmètre : reste dans ton domaine et signale ce qui relève d'un collègue.",
      );
    } else {
      lines.push(
        "Réunion de direction : n'interviens que si tu apportes quelque chose de pertinent pour ton périmètre.",
      );
    }
    if (room.allowPass) {
      lines.push(
        "Si tu n'as rien d'utile à ajouter, réponds exactement « PASS » (un seul mot) : rien ne sera affiché.",
      );
    }
    if (room.consult) {
      lines.push(
        "Tu peux interroger un collègue avec l'outil consult_agent (3 fois au plus) ; il ne voit que ta question.",
      );
    }
  }
  return { id: "room", title: "Salle partagée", content: lines.join("\n") };
}

/**
 * Historique envoyé au modèle, vu depuis `selfId` : ses propres messages sont des tours d'assistant,
 * ceux des autres (PDG compris dans une salle) des tours utilisateur nommés. Les plus récents
 * d'abord, dans la limite du budget ; la conversation commence toujours par un tour utilisateur.
 */
function toHistory(
  stored: StoredMessage[],
  selfId: string,
  inRoom: boolean,
  budgetTokens: number,
): ChatMessage[] {
  let used = 0;
  const kept: ChatMessage[] = [];
  for (const message of [...stored].reverse()) {
    if (message.senderType !== "user" && message.senderType !== "agent") continue;
    const note = attachmentNote(message.attachments);
    let entry: ChatMessage;
    if (message.senderType === "agent" && message.senderAgentId === selfId) {
      entry = { role: "assistant", content: message.content };
    } else if (message.senderType === "agent") {
      entry = { role: "user", content: `[${message.senderName ?? "Collègue"}] ${message.content}` };
    } else {
      entry = {
        role: "user",
        content: `${inRoom ? "[PDG] " : ""}${message.content}${note}`,
      };
    }
    used += estimateTokens(entry.content);
    if (used > budgetTokens) break;
    kept.push(entry);
  }
  kept.reverse();
  // Fusionne les tours utilisateur consécutifs et retire les ouvertures de rôle assistant.
  const merged: ChatMessage[] = [];
  for (const entry of kept) {
    const last = merged.at(-1);
    if (last?.role === "user" && entry.role === "user") {
      merged[merged.length - 1] = { role: "user", content: `${last.content}\n\n${entry.content}` };
    } else {
      merged.push(entry);
    }
  }
  while (merged[0]?.role === "assistant") merged.shift();
  return merged;
}

/** Texte et pièces binaires d'un message, à partir des fichiers déposés. */
async function resolveAttachments(
  runtime: InvocationRuntime,
  ids: string[],
): Promise<{ text: string; binary: MessageAttachment[]; refs: AttachmentRef[] }> {
  const parts: string[] = [];
  const binary: MessageAttachment[] = [];
  const refs: AttachmentRef[] = [];
  for (const id of ids) {
    const loaded = await runtime.loadAttachment(id);
    if (!loaded) {
      throw new AppError("not_found", `Pièce jointe ${id} introuvable.`, {
        userMessage: "Une pièce jointe est introuvable ou n'est pas accessible.",
      });
    }
    refs.push(loaded.ref);
    if (loaded.kind === "text") {
      parts.push(
        `--- Pièce jointe « ${loaded.ref.name} » ---\n${loaded.text.slice(0, ATTACHMENT_TEXT_CHARS)}${loaded.truncated ? "\n[…contenu tronqué]" : ""}\n--- fin de la pièce jointe ---`,
      );
    } else if (loaded.kind === "binary") {
      binary.push(loaded.attachment);
    } else {
      parts.push(
        `[Pièce jointe « ${loaded.ref.name} » (${loaded.ref.mimeType}) : format non lisible par l'agent.]`,
      );
    }
  }
  return { text: parts.join("\n\n"), binary, refs };
}

/**
 * Invoque un agent : construit son contexte (instructions, mémoire, mission, échanges précédents),
 * appelle le modèle configuré (en streaming si `onEvent` est fourni), exécute les outils demandés
 * (boucle bornée), puis enregistre la réponse, la consommation et chaque action au journal.
 *
 * Deux usages : conversation directe (`message` du PDG, enregistré ici) ou salle partagée
 * (`room` : l'historique commun est lu, le message du PDG a déjà été enregistré par l'appelant).
 * Voir docs/architecture/agent-invocation.md et docs/architecture/agent-collaboration.md.
 */
/** Charge un contexte facultatif : une panne de la mémoire ne doit jamais empêcher l'agent de répondre. */
async function safely<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch {
    return fallback;
  }
}

export async function invokeAgent(
  ports: InvocationPorts,
  request: InvocationRequest,
  options: InvocationOptions = {},
): Promise<InvocationOutcome> {
  const { runtime, engine, registry } = ports;
  const maxRounds = options.maxRounds ?? 6;
  const now = options.now ?? new Date();
  const startedAt = Date.now();
  const room = request.room;
  const emit = options.onEvent;

  const agent = await ports.getAgent(request.agentId);
  if (!agent) {
    throw new AppError("not_found", "Agent introuvable.", {
      userMessage: "Cet agent est introuvable.",
    });
  }
  if (agent.status !== "active") {
    throw new AppError("conflict", `Agent ${agent.status}.`, {
      userMessage: `${agent.displayName} n'est pas actif : activez-le avant de lui parler.`,
    });
  }
  const resolved = resolveAgentModel(engine, agent);
  const model = resolved?.model ?? (`${agent.modelProvider}/${agent.modelName}` as ModelReference);
  if (!resolved) {
    throw new AppError(
      "dependency_unavailable",
      `Fournisseur ${agent.modelProvider} non configuré.`,
      {
        userMessage: `Le fournisseur « ${agent.modelProvider} » de cet agent n'est pas configuré sur le serveur (clé API manquante).`,
      },
    );
  }
  if (room && !request.conversationId) {
    throw new AppError("validation_error", "Salle sans conversation.", {
      userMessage: "Cette salle n'existe pas.",
    });
  }
  if (request.regenerate && (room || !request.conversationId)) {
    throw new AppError("validation_error", "Régénération impossible ici.", {
      userMessage: "Il n'y a pas de réponse à régénérer.",
    });
  }
  if (!room && !request.message && !request.regenerate) {
    throw new AppError("validation_error", "Message manquant.", {
      userMessage: "Le message est vide.",
    });
  }

  const mission = request.missionId ? await runtime.getMission(request.missionId) : null;
  if (request.missionId && !mission) {
    throw new AppError("not_found", "Mission introuvable.", {
      userMessage: "Cette mission est introuvable.",
    });
  }
  const missionId = mission?.id ?? null;

  // --- Contexte ---------------------------------------------------------------------------
  const grants = await ports.getGrants(agent.id);
  const roomMode = room?.consult !== undefined;
  const tools = registry.availableFor(grants, { room: roomMode });
  const memory = buildMemoryContext(await ports.listMemory(agent.id), { now });

  const extraSections: PromptSection[] = [
    {
      id: "date",
      title: "Date",
      content: `Nous sommes le ${now.toISOString().slice(0, 10)} (UTC).`,
    },
  ];
  if (mission) {
    extraSections.push({
      id: "mission",
      title: "Mission en cours",
      content: [
        `${mission.reference} — ${mission.title}`,
        `Statut : ${mission.status} · Priorité : ${mission.priority} · Avancement : ${mission.progress} %`,
        mission.dueAt ? `Échéance : ${mission.dueAt.slice(0, 10)}` : null,
        mission.description,
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }
  if (room) extraSections.push(roomSection(room, agent.displayName));
  if (memory.text) {
    extraSections.push({ id: "memory", title: "Mémoire opérationnelle", content: memory.text });
  }
  // Retours du PDG sur les demandes/escalades de l'agent : il ne doit pas reposer la même question.
  const feedback = await safely(
    () => runtime.getDecisionFeedback(agent.id, mission?.id ?? null),
    [],
  );
  if (feedback.length > 0) {
    extraSections.push({
      id: "decision_feedback",
      title: "Réponses récentes du PDG à tes demandes",
      content: feedback
        .map(
          (f) =>
            `- ${f.reference} « ${f.title} » : ${f.status}${f.comment ? ` — ${f.comment}` : ""}`,
        )
        .join("\n"),
    });
  }
  // Coordination : rôle dans la mission et derniers échanges structurés.
  const coordination = mission
    ? await safely(() => runtime.getCoordination(mission.id, agent.id), null)
    : null;
  if (coordination && coordination.team.length > 1) {
    const me = coordination.team.find((member) => member.agentId === agent.id);
    extraSections.push({
      id: "coordination",
      title: "Coordination de la mission",
      content: [
        `Équipe : ${coordination.team.map((m) => `${m.name} (${m.role === "lead" ? "coordinateur" : m.role === "reviewer" ? "relecteur" : "contributeur"})`).join(", ")}.`,
        me ? `Ton rôle : ${me.role === "lead" ? "coordinateur" : "contributeur"}.` : null,
        coordination.exchanges.length > 0
          ? "Échanges récents :\n" +
            coordination.exchanges
              .map(
                (e) =>
                  `- [${e.kind}] ${e.from.name}${e.to ? ` → ${e.to.name}` : ""} : ${e.subject} — ${e.content.slice(0, 300)}`,
              )
              .join("\n")
          : null,
        "Utilise l'outil mission_exchange pour solliciter ou répondre (échanges limités et journalisés).",
      ]
        .filter(Boolean)
        .join("\n"),
    });
  }
  // Mémoire longue durée : passages les plus proches du sujet courant.
  let knowledgeUsed = 0;
  if (ports.knowledge) {
    const query = [
      request.message ?? room?.instruction ?? "",
      mission ? `${mission.title} ${mission.description ?? ""}` : "",
    ]
      .join(" ")
      .trim()
      .slice(0, 1000);
    if (query.length > 3) {
      const hits: KnowledgeHit[] = await safely(
        () => ports.knowledge!.search({ agentId: agent.id, query, limit: 6 }),
        [],
      );
      const picked: string[] = [];
      let used = 0;
      for (const hit of hits) {
        const line = `- (${hit.sourceType}) ${hit.title} : ${hit.content}`;
        const cost = estimateTokens(line);
        if (used + cost > 1500) break;
        used += cost;
        picked.push(line);
      }
      knowledgeUsed = picked.length;
      if (picked.length > 0) {
        extraSections.push({
          id: "knowledge",
          title: "Souvenirs pertinents (mémoire longue durée)",
          content: picked.join("\n"),
        });
      }
    }
  }
  const prompt = buildSystemPrompt({
    displayName: agent.displayName,
    title: agent.title,
    departmentName: agent.departmentName,
    personality: agent.personality,
    systemInstructions: agent.systemInstructions,
    responsibilities: agent.responsibilities,
    autonomyLevel: agent.autonomyLevel,
    behavior: agent.behavior,
    tools: tools.map((tool) => ({ name: tool.name, description: tool.description })),
    extraSections,
  });

  // --- Échanges précédents et message courant ---------------------------------------------
  const historyBudget = options.historyBudgetTokens ?? 8000;
  let conversationId = request.conversationId ?? null;
  let conversationCreated = false;
  let history: ChatMessage[] = [];
  if (conversationId && room?.kind !== "consult") {
    history = toHistory(
      await runtime.listMessages(conversationId, 60),
      agent.id,
      room !== undefined,
      historyBudget,
    );
  } else if (!conversationId) {
    conversationId = await runtime.startConversation({
      agentId: agent.id,
      title: (request.message ?? "").slice(0, 80),
      missionId,
    });
    conversationCreated = true;
  }
  const activeConversationId = conversationId!;

  const messages: ChatMessage[] = [...history];
  let userMessageId: string | null = null;
  if (!room && request.regenerate) {
    if (messages.at(-1)?.role !== "user") {
      throw new AppError("validation_error", "Aucun message à rejouer.", {
        userMessage: "Il n'y a pas de message du PDG à rejouer.",
      });
    }
  } else if (!room) {
    const files = await resolveAttachments(runtime, request.attachmentIds ?? []);
    const text = [request.message!, files.text].filter(Boolean).join("\n\n");
    userMessageId = await runtime.recordMessage({
      conversationId: activeConversationId,
      sender: "user",
      agentId: agent.id,
      content: request.message!,
      attachments: files.refs,
    });
    messages.push({
      role: "user",
      content: text,
      ...(files.binary.length > 0 ? { attachments: files.binary } : {}),
    });
  } else {
    const turn =
      room.instruction ??
      (messages.at(-1)?.role === "user"
        ? ""
        : "Poursuis la discussion : réagis à ce qui vient d'être dit si c'est utile pour ton périmètre.");
    if (turn) {
      const last = messages.at(-1);
      if (last?.role === "user") {
        messages[messages.length - 1] = { role: "user", content: `${last.content}\n\n${turn}` };
      } else {
        messages.push({ role: "user", content: turn });
      }
    }
  }
  emit?.({ type: "start", conversationId: activeConversationId, userMessageId });

  // --- Boucle modèle ↔ outils --------------------------------------------------------------
  const definitions = registry.definitionsFor(grants, { room: roomMode });
  const toolReports: ToolCallReport[] = [];
  const callCounts = new Map<string, number>();
  const usage = { inputTokens: 0, outputTokens: 0 };
  let reply = "";
  let finishReason = "stop";
  let servedModel: string = model;
  let rounds = 0;
  let deniedCount = 0;

  try {
    for (;;) {
      rounds += 1;
      if (rounds > 1) emit?.({ type: "round", round: rounds });
      const started = Date.now();
      if (ports.safeguards) {
        // Fermé par défaut : si le contrôle échoue, l'appel n'est pas fait.
        const gate = await ports.safeguards
          .check({ agentId: agent.id, missionId, purpose: "model_call" })
          .catch(() => ({
            allowed: false,
            code: "unavailable",
            message:
              "Les garde-fous de sécurité sont indisponibles : appel suspendu par précaution.",
          }));
        if (!gate.allowed) throw safeguardError(gate);
      }
      if (ports.budget) {
        const verdict = await safely(() => ports.budget!.check(), { blocked: false });
        if (verdict.blocked) {
          throw new AppError("forbidden", "Budget IA mensuel dépassé.", {
            userMessage:
              verdict.message ??
              "Le budget IA mensuel est dépassé : les appels au modèle sont suspendus (réglage « arrêt strict »).",
          });
        }
      }
      let result;
      try {
        result = await engine.generate({
          model,
          system: prompt.prompt,
          messages,
          ...(definitions.length > 0 ? { tools: definitions } : {}),
          maxOutputTokens: options.maxOutputTokens ?? 4096,
          ...(options.signal ? { signal: options.signal } : {}),
          ...(emit ? { onTextDelta: (text: string) => emit({ type: "delta", text }) } : {}),
        });
      } catch (error) {
        await runtime.recordUsage({
          agentId: agent.id,
          missionId,
          provider: agent.modelProvider,
          model: agent.modelName,
          operation: "agent_invocation",
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: Date.now() - started,
          succeeded: false,
          errorCode: error instanceof AIProviderError ? error.kind : "unknown",
        });
        throw error;
      }
      usage.inputTokens += result.usage.inputTokens;
      usage.outputTokens += result.usage.outputTokens;
      servedModel = `${result.provider}/${result.model}`;
      await runtime.recordUsage({
        agentId: agent.id,
        missionId,
        provider: result.provider,
        model: result.model,
        operation: "agent_invocation",
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        latencyMs: result.latencyMs,
        succeeded: true,
      });
      finishReason = result.finishReason;
      reply = result.text;
      messages.push(result.message);

      if (result.toolCalls.length === 0 || rounds >= maxRounds) {
        if (result.toolCalls.length > 0) finishReason = "max_rounds";
        break;
      }
      for (const call of result.toolCalls) {
        const outcome = await registry.execute(call, grants, {
          journal: runtime.toolJournal(),
          callCounts,
          agentId: agent.id,
          missionId,
          conversationId: activeConversationId,
          services: ports.services,
          ...(ports.outputs ? { outputs: ports.outputs } : {}),
          ...(room?.consult ? { consult: room.consult } : {}),
        });
        const report: ToolCallReport = {
          tool: outcome.tool,
          status: outcome.status,
          summary: toolReportSummary(outcome.tool, outcome.summary),
        };
        toolReports.push(report);
        if (outcome.status === "denied") deniedCount += 1;
        emit?.({ type: "tool", report });
        await runtime.recordEvent({
          agentId: agent.id,
          action: "agent.tool_called",
          outcome:
            outcome.status === "ok"
              ? "success"
              : outcome.status === "pending_approval"
                ? "pending_approval"
                : outcome.status === "denied"
                  ? "denied"
                  : outcome.status === "simulated"
                    ? "success"
                    : "failed",
          entityType: "tool",
          missionId,
          capability: registry.get(call.name)?.capability ?? "",
          details: {
            tool: call.name,
            input: call.arguments,
            ...(outcome.status === "error" || outcome.status === "denied"
              ? { message: outcome.message }
              : {}),
          },
        });
        // Une décision proposée (outil dédié, ou action soumise à validation) est tracée à part.
        const approvalId =
          outcome.status === "pending_approval"
            ? outcome.approvalId
            : outcome.status === "ok" && call.name === "propose_decision"
              ? (outcome.output as { approvalId: string }).approvalId
              : null;
        if (approvalId) {
          await runtime.recordEvent({
            agentId: agent.id,
            action: "agent.decision_proposed",
            outcome: "pending_approval",
            entityType: "approval",
            entityId: approvalId,
            missionId,
            details: { tool: call.name, conversationId: activeConversationId },
          });
        }
        const content =
          outcome.status === "ok"
            ? JSON.stringify(outcome.output).slice(0, TOOL_RESULT_CHARS)
            : outcome.message;
        messages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content,
          isError: outcome.status !== "ok" && outcome.status !== "simulated",
        });
      }
    }
  } catch (error) {
    await runtime.recordEvent({
      agentId: agent.id,
      action: "agent.invoked",
      outcome: "failed",
      entityType: "conversation",
      entityId: activeConversationId,
      missionId,
      details: { error: error instanceof Error ? error.message : String(error), rounds },
    });
    if (error instanceof AIProviderError) {
      throw new AppError("dependency_unavailable", error.message, {
        cause: error,
        userMessage: describeProviderError(error),
      });
    }
    throw error;
  }

  // Escalade automatique (docs/architecture/escalation.md) : l'agent s'est heurté à des refus répétés
  // ou n'a pas pu terminer ses actions → le PDG est alerté via la file d'approbations.
  if (ports.services.raiseBlocker && (deniedCount >= 3 || finishReason === "max_rounds")) {
    const outOfScope = deniedCount >= 3;
    try {
      await ports.services.raiseBlocker({
        agentId: agent.id,
        missionId,
        kind: outOfScope ? "out_of_scope" : "uncertain",
        title: outOfScope
          ? `${agent.displayName} bute sur des actions hors périmètre`
          : `${agent.displayName} n'a pas pu terminer son travail`,
        description: outOfScope
          ? `${deniedCount} appels d'outils ont été refusés au cours d'une même invocation.`
          : `La limite de ${maxRounds} tours a été atteinte alors que des actions restaient à exécuter.`,
        question: outOfScope
          ? "Faut-il élargir ses permissions, reprendre la main ou reformuler la demande ?"
          : "Souhaitez-vous qu'il poursuive, ou préférez-vous préciser la demande ?",
        options: [],
        blockMission: false,
      });
    } catch {
      // L'escalade automatique ne doit jamais faire échouer la réponse déjà produite.
    }
  }

  const base = {
    conversationId: activeConversationId,
    userMessageId,
    model: servedModel,
    finishReason,
    rounds,
    usage,
    toolCalls: toolReports,
    memoryEntriesUsed: memory.included.length + knowledgeUsed,
    contextTokens: prompt.estimatedTokens,
    conversationCreated,
  };

  // Réunion : l'agent passe son tour — rien n'est enregistré dans la conversation.
  if (room?.allowPass && PASS.test(reply)) {
    await runtime.recordEvent({
      agentId: agent.id,
      action: "agent.message_skipped",
      outcome: "success",
      entityType: "conversation",
      entityId: activeConversationId,
      missionId,
      details: { model: servedModel, tokens: usage },
    });
    return {
      ...base,
      reply: "",
      messageId: null,
      durationMs: Date.now() - startedAt,
      skipped: true,
    };
  }

  if (!reply.trim()) {
    reply =
      finishReason === "max_rounds"
        ? "Je n'ai pas pu terminer : trop d'appels d'outils successifs. Reformulez ou précisez la demande."
        : "(Réponse vide du modèle.)";
  }

  // Contrôle de la réponse finale (P69) : une réponse bloquée est remplacée par un avis, jamais
  // enregistrée telle quelle. Limite : le texte déjà diffusé en streaming ne peut pas être rappelé.
  let outputBlocked = false;
  let outputFlagged = false;
  if (ports.outputs) {
    const verdict = await ports.outputs
      .validate(
        { surface: "message", subject: "message", text: reply },
        { agentId: agent.id, missionId },
      )
      .catch(() => null);
    if (verdict?.verdict === "block") {
      outputBlocked = true;
      reply = `⚠️ Ma réponse a été retenue par le contrôle qualité et n'a pas été enregistrée. ${describeBlock(verdict)}`;
    } else if (verdict?.verdict === "warn") {
      outputFlagged = true;
    }
  }

  const durationMs = Date.now() - startedAt;
  const messageId = await runtime.recordMessage({
    conversationId: activeConversationId,
    sender: "agent",
    agentId: agent.id,
    content: reply,
    replyTo: room?.replyTo,
    metadata: {
      model: servedModel,
      finishReason,
      rounds,
      usage,
      durationMs,
      configVersion: agent.configVersion,
      toolCalls: toolReports,
      ...(outputBlocked ? { outputBlocked: true } : {}),
      ...(outputFlagged ? { outputFlagged: true } : {}),
      ...(room?.messageKind ? { kind: room.messageKind } : {}),
    },
  });

  await runtime.recordEvent({
    agentId: agent.id,
    action: room?.kind === "consult" ? "agent.message_consultation_reply" : "agent.message_sent",
    outcome: "success",
    entityType: "message",
    entityId: messageId,
    missionId,
    details: {
      conversationId: activeConversationId,
      model: servedModel,
      tokens: usage,
      durationMs,
      chars: reply.length,
    },
  });
  if (missionId && room?.kind !== "consult") {
    await runtime.recordEvent({
      agentId: agent.id,
      action: "agent.mission_executed",
      outcome: "success",
      entityType: "mission",
      entityId: missionId,
      missionId,
      details: { conversationId: activeConversationId, rounds, toolCalls: toolReports.length },
    });
  }

  return { ...base, reply, messageId, durationMs, skipped: false };
}
