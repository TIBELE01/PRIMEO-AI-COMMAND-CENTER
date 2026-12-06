import {
  createMemoryToolJournal,
  executeApprovedAction,
  ToolRegistry,
  type AgentTool,
  type ApprovedActionPorts,
} from "@primeo/agent-system";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AGENT_ID, fakeServices, toolCall } from "./runtime-fakes";

type Claim = Awaited<ReturnType<ApprovedActionPorts["runtime"]["claimApprovedAction"]>>;
const APPROVAL = "66666666-6666-4666-8666-666666666666";

function build(options: { level?: 1 | 2 | 3; minLevel?: 1 | 2 | 3; execute?: () => unknown } = {}) {
  const state = { executed: 0, simulated: 0 };
  const tool: AgentTool = {
    name: "demo_write",
    capability: "demo.write",
    title: "Écriture de démo",
    description: "démo",
    effect: "write",
    ...(options.minLevel ? { minLevel: options.minLevel } : {}),
    input: z.object({ n: z.number() }),
    output: z.object({ ok: z.boolean() }),
    async dryRun() {
      state.simulated += 1;
      return { ok: true, summary: "ferait X", effects: ["X"] };
    },
    async execute() {
      state.executed += 1;
      return (options.execute?.() ?? { ok: true }) as never;
    },
  } as AgentTool;
  const registry = new ToolRegistry().register(tool);
  const { services, calls } = fakeServices();
  const journal = createMemoryToolJournal();
  const finished: unknown[] = [];
  let claim: Claim = {
    alreadyExecuted: false,
    agentId: AGENT_ID,
    missionId: null,
    level: 2,
    reference: "V-2027-000001",
    title: "Écriture de démo",
    capability: "demo.write",
    tool: "demo_write",
    input: { n: 1 },
  };
  const ports: ApprovedActionPorts = {
    registry,
    getGrants: async () => [{ capability: "demo.write", authorizationLevel: options.level ?? 2 }],
    runtime: {
      claimApprovedAction: async () => claim,
      finishApprovedAction: async (input) => {
        finished.push(input);
      },
      toolJournal: () => journal,
    },
    services,
  };
  return {
    ports,
    state,
    calls,
    finished,
    journal,
    setClaim: (next: Claim) => {
      claim = next;
    },
  };
}

describe("P63 — exécution d'une action approuvée", () => {
  it("sans approbation, l'outil de niveau 2 ne s'exécute pas ; approuvé, le moteur l'exécute une fois", async () => {
    const { ports, state, calls, finished, journal } = build();
    const blocked = await ports.registry.execute(
      toolCall("demo_write", { n: 1 }),
      await ports.getGrants(AGENT_ID),
      {
        agentId: AGENT_ID,
        missionId: null,
        conversationId: null,
        services: ports.services,
        journal,
      },
    );
    expect(blocked.status).toBe("pending_approval");
    expect(state.executed).toBe(0);
    expect(calls.map((c) => c.name)).toEqual(["requestApproval"]);

    const result = await executeApprovedAction(ports, APPROVAL);
    expect(result.status).toBe("executed");
    expect(state.executed).toBe(1);
    // La simulation préalable est rejouée juste avant l'exécution réelle.
    expect(state.simulated).toBe(2);
    expect(finished).toEqual([
      expect.objectContaining({ approvalId: APPROVAL, ok: true, output: { ok: true } }),
    ]);
    // Le journal des outils relie l'exécution à la demande approuvée.
    const last = journal.rows.at(-1);
    expect(last).toMatchObject({ status: "ok" });
  });

  it("déjà exécutée : rien ne se rejoue", async () => {
    const { ports, state, setClaim } = build();
    setClaim({ alreadyExecuted: true });
    expect((await executeApprovedAction(ports, APPROVAL)).status).toBe("already_executed");
    expect(state.executed).toBe(0);
  });

  it("l'agent a perdu son autorisation depuis : refus définitif, échec tracé", async () => {
    const { ports, state, finished } = build();
    ports.getGrants = async () => [];
    const result = await executeApprovedAction(ports, APPROVAL);
    expect(result).toMatchObject({ status: "failed", retryable: false });
    expect(state.executed).toBe(0);
    expect(finished[0]).toMatchObject({ ok: false });
  });

  it("une erreur d'exécution est tracée et réessayable", async () => {
    const { ports, finished } = build({
      execute: () => {
        throw new Error("Service indisponible");
      },
    });
    const result = await executeApprovedAction(ports, APPROVAL);
    expect(result).toMatchObject({ status: "failed", retryable: true });
    expect(finished[0]).toMatchObject({ ok: false, summary: "Service indisponible" });
  });

  it("une demande sans outil (décision, escalade) n'a rien à exécuter", async () => {
    const { ports, setClaim, finished } = build();
    setClaim({
      alreadyExecuted: false,
      agentId: AGENT_ID,
      missionId: null,
      level: 2,
      reference: "V-1",
      title: "Décision",
      capability: null,
      tool: null,
      input: {},
    });
    expect(await executeApprovedAction(ports, APPROVAL)).toMatchObject({
      status: "failed",
      retryable: false,
    });
    expect(finished).toHaveLength(1);
  });

  it("niveau 3 : même autorisation de niveau 1, le plancher impose la validation", async () => {
    const { ports, journal } = build({ level: 1, minLevel: 3 });
    const outcome = await ports.registry.execute(
      toolCall("demo_write", { n: 1 }),
      await ports.getGrants(AGENT_ID),
      {
        agentId: AGENT_ID,
        missionId: null,
        conversationId: null,
        services: ports.services,
        journal,
      },
    );
    expect(outcome.status).toBe("pending_approval");
  });
});
