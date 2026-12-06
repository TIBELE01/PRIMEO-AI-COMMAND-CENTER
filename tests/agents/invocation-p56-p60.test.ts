import {
  createBuiltinToolRegistry,
  invokeAgent,
  type CoordinationView,
  type DecisionFeedback,
  type KnowledgePort,
  type ToolGrant,
} from "@primeo/agent-system";
import { describe, expect, it } from "vitest";
import {
  AGENT_ID,
  fakeRuntime,
  fakeServices,
  makeAgent,
  MISSION_ID,
  scriptedEngine,
  toolCall,
} from "./runtime-fakes";

const GRANTS: ToolGrant[] = [
  { capability: "database.query", authorizationLevel: 1, constraints: { datasets: ["missions"] } },
];

function setup(
  engine: ReturnType<typeof scriptedEngine>["engine"],
  extra: {
    knowledge?: KnowledgePort;
    budget?: { check(): Promise<{ blocked: boolean; message?: string }> };
    feedback?: DecisionFeedback[];
    coordination?: CoordinationView | null;
    withBlocker?: boolean;
  } = {},
) {
  const rt = fakeRuntime();
  if (extra.feedback) rt.runtime.getDecisionFeedback = async () => extra.feedback!;
  if (extra.coordination !== undefined) {
    rt.runtime.getCoordination = async () => extra.coordination!;
  }
  const blockers: Record<string, unknown>[] = [];
  const svc = fakeServices(
    extra.withBlocker === false
      ? {}
      : {
          raiseBlocker: async (input) => {
            blockers.push(input);
            return { approvalId: "a1", reference: "V-1", duplicate: false, missionBlocked: false };
          },
        },
  );
  return {
    rt,
    blockers,
    ports: {
      getAgent: async () => makeAgent(),
      getGrants: async () => GRANTS,
      listMemory: async () => [],
      runtime: rt.runtime,
      engine,
      registry: createBuiltinToolRegistry(),
      services: svc.services,
      ...(extra.knowledge ? { knowledge: extra.knowledge } : {}),
      ...(extra.budget ? { budget: extra.budget } : {}),
    },
  };
}

describe("invocation : contexte enrichi (P58, P59, P57)", () => {
  it("injecte les souvenirs de la mémoire longue durée dans le prompt", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "ok" })]);
    const { ports, rt } = setup(engine, {
      knowledge: {
        search: async () => [
          {
            id: 1,
            sourceType: "decision",
            sourceId: "x",
            title: "Gel du budget",
            content: "Le budget Q2 est gelé.",
            score: 0.9,
          },
        ],
      },
    });
    const result = await invokeAgent(ports, {
      agentId: AGENT_ID,
      message: "Où en est le budget ?",
    });
    expect(requests[0]?.system).toContain("Souvenirs pertinents");
    expect(requests[0]?.system).toContain("(decision) Gel du budget : Le budget Q2 est gelé.");
    expect(result.memoryEntriesUsed).toBe(1);
    expect(rt.usage[0]).toMatchObject({ operation: "agent_invocation" });
  });

  it("une recherche mémoire en panne ne casse pas la réponse", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "ok" })]);
    const { ports } = setup(engine, {
      knowledge: {
        search: async () => {
          throw new Error("index indisponible");
        },
      },
    });
    const result = await invokeAgent(ports, { agentId: AGENT_ID, message: "Bonjour à tous" });
    expect(result.reply).toBe("ok");
    expect(requests[0]?.system).not.toContain("Souvenirs pertinents");
  });

  it("rappelle les réponses du PDG aux demandes précédentes", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "ok" })]);
    const { ports } = setup(engine, {
      feedback: [
        {
          reference: "V-2027-000004",
          title: "Remise exceptionnelle",
          status: "rejected",
          escalation: false,
          question: null,
          comment: "Pas de remise au-delà de 10 %.",
          decidedAt: "2027-01-02T00:00:00.000Z",
        },
      ],
    });
    await invokeAgent(ports, { agentId: AGENT_ID, message: "Bonjour à tous" });
    expect(requests[0]?.system).toContain("V-2027-000004");
    expect(requests[0]?.system).toContain("Pas de remise au-delà de 10 %.");
  });

  it("présente l'équipe et les échanges de la mission au coordinateur", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "ok" })]);
    const { ports } = setup(engine, {
      coordination: {
        total: 1,
        team: [
          { agentId: AGENT_ID, name: "Directeur test", title: "Directeur", role: "lead" },
          { agentId: "b", name: "Directeur marketing", title: "CMO", role: "contributor" },
        ],
        exchanges: [
          {
            id: 1,
            kind: "assignment",
            subject: "Plan média",
            content: "Prépare le plan média.",
            depth: 0,
            from: { id: AGENT_ID, name: "Directeur test" },
            to: { id: "b", name: "Directeur marketing" },
          },
        ],
      },
    });
    await invokeAgent(ports, { agentId: AGENT_ID, message: "Avance", missionId: MISSION_ID });
    const system = requests[0]?.system ?? "";
    expect(system).toContain("Coordination de la mission");
    expect(system).toContain("coordinateur");
    expect(system).toContain("[assignment] Directeur test → Directeur marketing : Plan média");
  });
});

describe("invocation : escalade automatique (P57)", () => {
  it("trois refus d'outils dans la même invocation déclenchent une escalade « hors périmètre »", async () => {
    const { engine } = scriptedEngine([
      () => ({
        toolCalls: [
          toolCall("database_query", { dataset: "agents" }, "c1"),
          toolCall("database_query", { dataset: "kpis" }, "c2"),
          toolCall("database_query", { dataset: "reports" }, "c3"),
        ],
      }),
      () => ({ text: "Je ne peux pas." }),
    ]);
    const { ports, blockers } = setup(engine);
    const result = await invokeAgent(ports, { agentId: AGENT_ID, message: "Liste tout" });
    expect(result.toolCalls.filter((t) => t.status === "denied")).toHaveLength(3);
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatchObject({ kind: "out_of_scope", blockMission: false });
  });

  it("la limite de tours atteinte déclenche une escalade « incertitude »", async () => {
    const { engine } = scriptedEngine([
      () => ({ toolCalls: [toolCall("database_query", { dataset: "missions" })] }),
    ]);
    const { ports, blockers } = setup(engine);
    const result = await invokeAgent(
      ports,
      { agentId: AGENT_ID, message: "Boucle" },
      { maxRounds: 2 },
    );
    expect(result.finishReason).toBe("max_rounds");
    expect(blockers[0]).toMatchObject({ kind: "uncertain" });
  });

  it("aucune escalade pour une invocation normale ou un seul refus", async () => {
    const { engine } = scriptedEngine([
      () => ({ toolCalls: [toolCall("database_query", { dataset: "agents" })] }),
      () => ({ text: "ok" }),
    ]);
    const { ports, blockers } = setup(engine);
    await invokeAgent(ports, { agentId: AGENT_ID, message: "Liste" });
    expect(blockers).toHaveLength(0);
  });

  it("une escalade qui échoue ne fait pas échouer la réponse", async () => {
    const { engine } = scriptedEngine([
      () => ({
        toolCalls: [
          toolCall("database_query", { dataset: "agents" }, "c1"),
          toolCall("database_query", { dataset: "kpis" }, "c2"),
          toolCall("database_query", { dataset: "reports" }, "c3"),
        ],
      }),
      () => ({ text: "Réponse produite." }),
    ]);
    const { ports } = setup(engine);
    ports.services.raiseBlocker = async () => {
      throw new Error("base injoignable");
    };
    const result = await invokeAgent(ports, { agentId: AGENT_ID, message: "Liste tout" });
    expect(result.reply).toBe("Réponse produite.");
  });
});

describe("invocation : budget IA (P60)", () => {
  it("le garde-fou bloque l'appel au modèle, sans l'appeler", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "jamais" })]);
    const { ports } = setup(engine, {
      budget: { check: async () => ({ blocked: true, message: "Budget dépassé." }) },
    });
    await expect(invokeAgent(ports, { agentId: AGENT_ID, message: "Salut" })).rejects.toMatchObject(
      {
        code: "forbidden",
      },
    );
    expect(requests).toHaveLength(0);
  });

  it("un garde-fou en panne n'empêche pas de travailler", async () => {
    const { engine } = scriptedEngine([() => ({ text: "ok" })]);
    const { ports } = setup(engine, {
      budget: {
        check: async () => {
          throw new Error("lecture impossible");
        },
      },
    });
    expect((await invokeAgent(ports, { agentId: AGENT_ID, message: "Salut" })).reply).toBe("ok");
  });
});
