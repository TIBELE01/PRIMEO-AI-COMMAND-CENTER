import {
  AIProviderError,
  type AIEngine,
  type ChatMessage,
  type ModelReference,
} from "@primeo/ai-engine";
import {
  AppError,
  type Agent,
  type InvokeResult,
  type MemoryEntry,
  type ToolCallReport,
} from "@primeo/shared";
import { buildSystemPrompt, type PromptSection } from "../instructions/prompt";
import { buildMemoryContext } from "../memory/context";
import { estimateTokens } from "../memory/tokens";
import type { ToolGrant, ToolRegistry } from "../tools/registry";
import type { ToolServices } from "../tools/types";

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
  content: string;
  createdAt: string;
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
    agentId: string;
    content: string;
    metadata?: Record<string, unknown>;
  }): Promise<string>;
  listMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
  getMission(id: string): Promise<MissionContext | null>;
  recordUsage(input: {
    agentId: string;
    missionId: string | null;
    provider: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    succeeded: boolean;
    errorCode?: string;
  }): Promise<void>;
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

export interface InvocationPorts {
  getAgent(id: string): Promise<Agent | null>;
  /** Outils autorisés de l'agent (permissions actives, non expirées). */
  getGrants(agentId: string): Promise<ToolGrant[]>;
  listMemory(agentId: string): Promise<MemoryEntry[]>;
  runtime: InvocationRuntime;
  engine: AIEngine;
  registry: ToolRegistry;
  services: ToolServices;
}

export interface InvocationOptions {
  maxRounds?: number;
  historyBudgetTokens?: number;
  maxOutputTokens?: number;
  now?: Date;
  signal?: AbortSignal;
}

export interface InvocationRequest {
  agentId: string;
  message: string;
  conversationId?: string | undefined;
  missionId?: string | undefined;
}

const TOOL_RESULT_CHARS = 12_000;

const toolReportSummary = (tool: string, summary: string): string => `${tool} — ${summary}`;

/**
 * Invoque un agent : construit son contexte (instructions, mémoire, mission, échanges précédents),
 * appelle le modèle configuré, exécute les outils demandés (boucle bornée), puis enregistre la
 * réponse, la consommation et chaque action au journal d'activité. Voir
 * docs/architecture/agent-invocation.md.
 */
export async function invokeAgent(
  ports: InvocationPorts,
  request: InvocationRequest,
  options: InvocationOptions = {},
): Promise<InvokeResult> {
  const { runtime, engine, registry } = ports;
  const maxRounds = options.maxRounds ?? 6;
  const now = options.now ?? new Date();

  const agent = await ports.getAgent(request.agentId);
  if (!agent) {
    throw new AppError("not_found", "Agent introuvable.", {
      userMessage: "Cet agent est introuvable.",
    });
  }
  if (agent.status !== "active") {
    throw new AppError("conflict", `Agent ${agent.status}.`, {
      userMessage: "Cet agent n'est pas actif : activez-le avant de lui parler.",
    });
  }
  const model = `${agent.modelProvider}/${agent.modelName}` as ModelReference;
  if (!engine.isAvailable(model)) {
    throw new AppError(
      "dependency_unavailable",
      `Fournisseur ${agent.modelProvider} non configuré.`,
      {
        userMessage: `Le fournisseur « ${agent.modelProvider} » de cet agent n'est pas configuré sur le serveur (clé API manquante).`,
      },
    );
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
  const tools = registry.availableFor(grants);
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
  if (memory.text) {
    extraSections.push({ id: "memory", title: "Mémoire opérationnelle", content: memory.text });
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

  // Échanges précédents (les plus récents d'abord, dans la limite du budget), sans les rôles
  // d'ouverture invalides : une conversation envoyée au modèle commence par l'utilisateur.
  const historyBudget = options.historyBudgetTokens ?? 8000;
  let conversationId = request.conversationId ?? null;
  let history: ChatMessage[] = [];
  if (conversationId) {
    const stored = await runtime.listMessages(conversationId, 60);
    let used = 0;
    const kept: ChatMessage[] = [];
    for (const message of [...stored].reverse()) {
      if (message.senderType !== "user" && message.senderType !== "agent") continue;
      used += estimateTokens(message.content);
      if (used > historyBudget) break;
      kept.push(
        message.senderType === "user"
          ? { role: "user", content: message.content }
          : { role: "assistant", content: message.content },
      );
    }
    history = kept.reverse();
    while (history[0]?.role === "assistant") history.shift();
  } else {
    conversationId = await runtime.startConversation({
      agentId: agent.id,
      title: request.message.slice(0, 80),
      missionId,
    });
  }

  const userMessageId = await runtime.recordMessage({
    conversationId,
    sender: "user",
    agentId: agent.id,
    content: request.message,
  });

  // --- Boucle modèle ↔ outils --------------------------------------------------------------
  const messages: ChatMessage[] = [...history, { role: "user", content: request.message }];
  const definitions = registry.definitionsFor(grants);
  const toolReports: ToolCallReport[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  let reply = "";
  let finishReason = "stop";
  let servedModel: string = model;
  let rounds = 0;

  try {
    for (;;) {
      rounds += 1;
      const started = Date.now();
      let result;
      try {
        result = await engine.generate({
          model,
          system: prompt.prompt,
          messages,
          ...(definitions.length > 0 ? { tools: definitions } : {}),
          maxOutputTokens: options.maxOutputTokens ?? 4096,
          ...(options.signal ? { signal: options.signal } : {}),
        });
      } catch (error) {
        await runtime.recordUsage({
          agentId: agent.id,
          missionId,
          provider: agent.modelProvider,
          model: agent.modelName,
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
          agentId: agent.id,
          missionId,
          conversationId,
          services: ports.services,
        });
        toolReports.push({
          tool: outcome.tool,
          status: outcome.status,
          summary: toolReportSummary(outcome.tool, outcome.summary),
        });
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
            details: { tool: call.name, conversationId },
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
          isError: outcome.status !== "ok",
        });
      }
    }
  } catch (error) {
    await runtime.recordEvent({
      agentId: agent.id,
      action: "agent.invoked",
      outcome: "failed",
      entityType: "conversation",
      entityId: conversationId,
      missionId,
      details: { error: error instanceof Error ? error.message : String(error), rounds },
    });
    if (error instanceof AIProviderError) {
      throw new AppError("dependency_unavailable", error.message, {
        cause: error,
        userMessage:
          "Le fournisseur d'IA n'a pas pu répondre. Réessayez dans un instant ; si le problème persiste, vérifiez la clé API du serveur.",
      });
    }
    throw error;
  }

  if (!reply.trim()) {
    reply =
      finishReason === "max_rounds"
        ? "Je n'ai pas pu terminer : trop d'appels d'outils successifs. Reformulez ou précisez la demande."
        : "(Réponse vide du modèle.)";
  }

  const messageId = await runtime.recordMessage({
    conversationId,
    sender: "agent",
    agentId: agent.id,
    content: reply,
    metadata: {
      model: servedModel,
      finishReason,
      rounds,
      usage,
      configVersion: agent.configVersion,
      toolCalls: toolReports,
    },
  });

  await runtime.recordEvent({
    agentId: agent.id,
    action: "agent.message_sent",
    outcome: "success",
    entityType: "message",
    entityId: messageId,
    missionId,
    details: { conversationId, model: servedModel, tokens: usage, chars: reply.length },
  });
  if (missionId) {
    await runtime.recordEvent({
      agentId: agent.id,
      action: "agent.mission_executed",
      outcome: "success",
      entityType: "mission",
      entityId: missionId,
      missionId,
      details: { conversationId, rounds, toolCalls: toolReports.length },
    });
  }

  return {
    conversationId,
    userMessageId,
    messageId,
    reply,
    model: servedModel,
    finishReason,
    rounds,
    usage,
    toolCalls: toolReports,
    memoryEntriesUsed: memory.included.length,
    contextTokens: prompt.estimatedTokens,
  };
}
