import {
  Orchestrator,
  OrchestrationError,
  type OrchestratorPorts,
  type TraceSink,
} from "@primeo/orchestration";
import type { AgentSummary } from "@primeo/shared";
import { describe, expect, it, vi } from "vitest";

const AGENT = "00000000-0000-4000-8000-000000000002";
const MISSION = "00000000-0000-4000-8000-000000000009";

const agents = [
  {
    id: AGENT,
    displayName: "Clara",
    title: "Directrice financière",
    departmentName: null,
    responsibilities: ["budget"],
    personality: "",
    status: "active",
  },
] as unknown as AgentSummary[];

const trace = () => {
  const entries: { level: string; step: string; message: string }[] = [];
  const sink: TraceSink = {
    info: async (step, message) => void entries.push({ level: "info", step, message }),
    warn: async (step, message) => void entries.push({ level: "warn", step, message }),
    error: async (step, message) => void entries.push({ level: "error", step, message }),
  };
  return { sink, entries };
};

const ports = (overrides: Partial<OrchestratorPorts> = {}): OrchestratorPorts => ({
  listAgents: async () => agents,
  getMission: async () => ({
    id: MISSION,
    reference: "M-1",
    title: "Budget",
    description: null,
    status: "in_progress",
    priority: "normal",
    dueAt: null,
    assignees: [{ agentId: AGENT, role: "lead" }],
  }),
  invoke: vi.fn(async () => ({
    conversationId: "c",
    userMessageId: null,
    messageId: "m",
    reply: "Fait.",
    model: "test-model",
    finishReason: "stop",
    rounds: 2,
    usage: { inputTokens: 10, outputTokens: 5 },
    durationMs: 40,
    memoryEntriesUsed: 0,
    contextTokens: 1,
    toolCalls: [
      { tool: "database_query", status: "ok", summary: "3 lignes" },
      { tool: "http_fetch", status: "denied", summary: "Hors périmètre" },
    ],
    skipped: false,
    conversationCreated: true,
  })) as unknown as OrchestratorPorts["invoke"],
  ...overrides,
});

describe("Orchestrator", () => {
  it("déroule : réception → contexte → décision → invocation → outils → réponse, tout est journalisé", async () => {
    const { sink, entries } = trace();
    const p = ports();
    const outcome = await new Orchestrator(p).run({ type: "mission", missionId: MISSION }, sink);
    expect(outcome.invocations).toHaveLength(1);
    expect(outcome.invocations[0]).toMatchObject({ agentId: AGENT, rounds: 2, inputTokens: 10 });
    expect(entries.map((e) => e.step)).toEqual([
      "reception",
      "contexte",
      "decision",
      "invocation",
      "outil",
      "outil",
      "reponse",
    ]);
    // Un outil refusé est consigné en avertissement, pas en succès.
    expect(entries.filter((e) => e.step === "outil").map((e) => e.level)).toEqual(["info", "warn"]);
    const call = (p.invoke as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toMatchObject({ agentId: AGENT, missionId: MISSION });
    expect(call[0].message).toContain("Budget");
  });

  it("demande invalide : erreur définitive (non relançable) et journal d'erreur", async () => {
    const { sink, entries } = trace();
    const error = await new Orchestrator(ports())
      .run({ type: "mission" }, sink)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OrchestrationError);
    expect((error as OrchestrationError).retryable).toBe(false);
    expect(entries.at(-1)?.level).toBe("error");
  });

  it("mission terminée : aucun appel au modèle", async () => {
    const { sink, entries } = trace();
    const p = ports({
      getMission: async () => ({
        id: MISSION,
        reference: "M-1",
        title: "Budget",
        description: null,
        status: "completed",
        priority: "normal",
        dueAt: null,
        assignees: [],
      }),
    });
    const outcome = await new Orchestrator(p).run({ type: "mission", missionId: MISSION }, sink);
    expect(outcome.invocations).toEqual([]);
    expect(p.invoke).not.toHaveBeenCalled();
    expect(entries.some((e) => e.step === "decision" && e.level === "warn")).toBe(true);
  });

  it("mission introuvable : erreur définitive", async () => {
    const { sink } = trace();
    const p = ports({ getMission: async () => null });
    await expect(
      new Orchestrator(p).run({ type: "mission", missionId: MISSION }, sink),
    ).rejects.toThrow(/introuvable/);
  });

  it("une erreur du modèle remonte telle quelle (l'exécuteur décide de la relance)", async () => {
    const { sink } = trace();
    const boom = new Error("réseau coupé");
    const p = ports({
      invoke: async () => {
        throw boom;
      },
    });
    await expect(
      new Orchestrator(p).run({ type: "mission", missionId: MISSION }, sink),
    ).rejects.toBe(boom);
  });
});
