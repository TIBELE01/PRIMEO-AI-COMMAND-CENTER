import {
  AIEngine,
  type AIProvider,
  type GenerateRequest,
  type GenerateResult,
} from "@primeo/ai-engine";
import {
  createMemoryToolJournal,
  type InvocationRuntime,
  type LoadedAttachment,
  type ToolServices,
} from "@primeo/agent-system";
import type { Agent, AttachmentRef } from "@primeo/shared";

export const AGENT_ID = "11111111-1111-4111-8111-111111111111";
export const MISSION_ID = "22222222-2222-4222-8222-222222222222";

export function makeAgent(partial: Partial<Agent> = {}): Agent {
  return {
    id: AGENT_ID,
    slug: "directeur-financier",
    kind: "director",
    status: "active",
    displayName: "Directeur financier IA",
    title: "Directeur financier",
    personality: "Rigoureux et factuel.",
    systemInstructions: "Tu pilotes la finance de Primeo avec rigueur.",
    responsibilities: ["Suivre la trésorerie"],
    departmentId: "33333333-3333-4333-8333-333333333333",
    departmentName: "Direction financière",
    supervisorAgentId: null,
    modelProvider: "anthropic",
    modelName: "claude-sonnet-5-5",
    autonomyLevel: 1,
    behavior: { tone: "direct" },
    maxDelegationDepth: 2,
    monthlyBudgetUsd: null,
    configVersion: 3,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
    ...partial,
  };
}

type Step = (request: GenerateRequest) => Partial<GenerateResult> & { text?: string };

/** Moteur d'IA scripté : chaque appel suit l'étape suivante ; les requêtes sont conservées. */
export function scriptedEngine(steps: Step[]) {
  const requests: GenerateRequest[] = [];
  let index = 0;
  const provider: AIProvider = {
    id: "anthropic",
    async generate(request) {
      requests.push({ ...request, messages: [...request.messages] });
      const step = steps[Math.min(index, steps.length - 1)]!;
      index += 1;
      const out = step(request);
      const text = out.text ?? "";
      // Streaming : le texte est livré en deux fragments avant la réponse complète.
      if (request.onTextDelta && text) {
        const cut = Math.ceil(text.length / 2);
        request.onTextDelta(text.slice(0, cut));
        request.onTextDelta(text.slice(cut));
      }
      return {
        provider: "anthropic",
        model: request.model,
        text,
        toolCalls: out.toolCalls ?? [],
        finishReason: out.toolCalls?.length ? "tool_calls" : "stop",
        usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0 },
        latencyMs: 5,
        message: {
          role: "assistant",
          content: text,
          ...(out.toolCalls ? { toolCalls: out.toolCalls } : {}),
        },
        servedByFallbackModel: false,
        warnings: [],
        ...out,
      } as GenerateResult;
    },
  };
  return { engine: new AIEngine().register(provider), requests };
}

export const toolCall = (name: string, args: Record<string, unknown>, id = `call_${name}`) => ({
  id,
  name,
  arguments: args,
  rawArguments: JSON.stringify(args),
});

export function fakeRuntime(
  options: { agents?: Agent[]; files?: Record<string, LoadedAttachment> } = {},
) {
  const messages: {
    id: string;
    conversationId: string;
    senderType: "user" | "agent";
    senderAgentId: string | null;
    content: string;
    createdAt: string;
    metadata?: unknown;
    replyTo?: string | undefined;
    attachments: AttachmentRef[];
  }[] = [];
  const events: Parameters<InvocationRuntime["recordEvent"]>[0][] = [];
  const usage: Parameters<InvocationRuntime["recordUsage"]>[0][] = [];
  const conversations: { id: string; missionId: string | null }[] = [];
  const titles: Record<string, string> = {};
  const deliverables: Parameters<InvocationRuntime["publishDeliverable"]>[0][] = [];
  const names = new Map((options.agents ?? []).map((agent) => [agent.id, agent.displayName]));
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const journal = createMemoryToolJournal();
  const runtime: InvocationRuntime = {
    toolJournal: () => journal,
    getDecisionFeedback: async () => [],
    getCoordination: async () => null,
    async startConversation({ missionId }) {
      const conversationId = id();
      conversations.push({ id: conversationId, missionId });
      return conversationId;
    },
    async recordMessage({
      conversationId,
      sender,
      agentId,
      content,
      metadata,
      replyTo,
      attachments,
    }) {
      const messageId = id();
      messages.push({
        id: messageId,
        conversationId,
        senderType: sender,
        senderAgentId: sender === "agent" ? (agentId ?? null) : null,
        content,
        createdAt: new Date(Date.UTC(2027, 0, 1) + n * 1000).toISOString(),
        metadata,
        replyTo,
        attachments: attachments ?? [],
      });
      return messageId;
    },
    async listMessages(conversationId, limit) {
      return messages
        .filter((m) => m.conversationId === conversationId)
        .slice(-limit)
        .map((m) => ({
          id: m.id,
          senderType: m.senderType,
          senderAgentId: m.senderAgentId,
          senderName: m.senderAgentId ? (names.get(m.senderAgentId) ?? null) : null,
          content: m.content,
          createdAt: m.createdAt,
          attachments: m.attachments,
        }));
    },
    async loadAttachment(fileId) {
      return options.files?.[fileId] ?? null;
    },
    async publishDeliverable(input) {
      deliverables.push(input);
      return "77777777-7777-4777-8777-777777777777";
    },
    async setGeneratedTitle(conversationId, title) {
      titles[conversationId] = title;
      return true;
    },
    async getMission(missionId) {
      return missionId === MISSION_ID
        ? {
            id: MISSION_ID,
            reference: "M-2027-000001",
            title: "Préparer le budget",
            description: "Budget annuel",
            status: "in_progress",
            priority: "high",
            progress: 40,
            dueAt: "2027-03-31T00:00:00.000Z",
          }
        : null;
    },
    async recordUsage(input) {
      usage.push(input);
    },
    async recordEvent(input) {
      events.push(input);
    },
  };
  return { runtime, journal, messages, events, usage, conversations, titles, deliverables };
}

export function fakeServices(overrides: Partial<ToolServices> = {}) {
  const calls: { name: string; input: unknown }[] = [];
  const services: ToolServices = {
    async queryDataset(request) {
      calls.push({ name: "queryDataset", input: request });
      return [{ reference: "M-2027-000001", title: "Préparer le budget", status: "in_progress" }];
    },
    async readFileText(fileId, max) {
      calls.push({ name: "readFileText", input: { fileId, max } });
      return { name: "notes.txt", text: "Contenu du fichier", truncated: false };
    },
    async createMission(input) {
      calls.push({ name: "createMission", input });
      return { id: "44444444-4444-4444-8444-444444444444", reference: "M-2027-000002" };
    },
    async saveMemory(agentId, input) {
      calls.push({ name: "saveMemory", input: { agentId, input } });
      return { id: "55555555-5555-4555-8555-555555555555" };
    },
    async requestApproval(input) {
      calls.push({ name: "requestApproval", input });
      return { id: "66666666-6666-4666-8666-666666666666" };
    },
    ...overrides,
  };
  return { services, calls };
}
