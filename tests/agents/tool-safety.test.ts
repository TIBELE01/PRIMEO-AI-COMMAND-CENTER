import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  createBuiltinToolRegistry,
  createMemoryToolJournal,
  ToolRegistry,
  type AgentTool,
  type ToolGrant,
} from "@primeo/agent-system";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AGENT_ID, fakeServices, toolCall } from "./runtime-fakes";

function setup(options: Parameters<typeof createMemoryToolJournal>[0] = {}) {
  const { services, calls } = fakeServices();
  const journal = createMemoryToolJournal(options);
  const base = { agentId: AGENT_ID, missionId: null, conversationId: null, services, journal };
  return { calls, journal, base };
}
const grant = (capability: string, level: 1 | 2 | 3 = 1): ToolGrant => ({
  capability,
  authorizationLevel: level,
});

function writeTool(overrides: Partial<AgentTool> = {}) {
  const state = { executed: 0, simulated: 0 };
  const tool: AgentTool = {
    name: "demo_write",
    capability: "demo.write",
    title: "Écriture de démo",
    description: "démo",
    effect: "write",
    input: z.object({ n: z.number() }),
    output: z.object({ ok: z.boolean() }),
    async dryRun() {
      state.simulated += 1;
      return { ok: true, summary: "ferait X", effects: ["X"] };
    },
    async execute() {
      state.executed += 1;
      return { ok: true };
    },
    ...overrides,
  } as AgentTool;
  return { tool, state };
}

describe("exécution sécurisée des outils (P56)", () => {
  it("refuse d'enregistrer un outil d'écriture sans simulation", () => {
    const { tool } = writeTool();
    const sansSimulation: Partial<AgentTool> = { ...tool };
    delete sansSimulation.dryRun;
    expect(() => new ToolRegistry().register(sansSimulation as AgentTool)).toThrow(/simulation/);
  });

  it("l'écriture est précédée d'une simulation, puis exécutée et journalisée", async () => {
    const { tool, state } = writeTool();
    const { base, journal } = setup();
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write")], base);
    expect(outcome.status).toBe("ok");
    expect(state).toEqual({ executed: 1, simulated: 1 });
    expect(journal.rows).toHaveLength(1);
    expect(journal.rows[0]).toMatchObject({ mode: "real", status: "ok", effect: "write" });
  });

  it("dry-run : simule sans jamais exécuter", async () => {
    const { tool, state } = writeTool();
    const { base, journal } = setup();
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write")], { ...base, dryRun: true });
    expect(outcome.status).toBe("simulated");
    expect(state).toEqual({ executed: 0, simulated: 1 });
    expect(journal.rows[0]).toMatchObject({ mode: "dry_run", status: "simulated" });
  });

  it("simulation négative : l'exécution est bloquée", async () => {
    const { tool, state } = writeTool({
      dryRun: async () => ({ ok: false, summary: "doublon détecté", effects: [] }),
    });
    const { base, journal } = setup();
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write")], base);
    expect(outcome.status).toBe("error");
    expect(outcome).toMatchObject({ message: expect.stringContaining("doublon détecté") });
    expect(state.executed).toBe(0);
    expect(journal.rows[0]?.status).toBe("simulation_failed");
  });

  it("une simulation qui plante bloque l'exécution", async () => {
    const { tool, state } = writeTool({
      dryRun: async () => {
        throw new Error("précondition KO");
      },
    });
    const { base } = setup();
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write")], base);
    expect(outcome.status).toBe("error");
    expect(state.executed).toBe(0);
  });

  it("autonomie 2 : validation humaine demandée, rien d'exécuté", async () => {
    const { tool, state } = writeTool();
    const { base, calls, journal } = setup();
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write", 2)], base);
    expect(outcome.status).toBe("pending_approval");
    expect(state.executed).toBe(0);
    expect(calls.map((c) => c.name)).toEqual(["requestApproval"]);
    expect(journal.rows[0]?.status).toBe("pending_approval");
  });

  it("limite de fréquence : l'appel au-delà du plafond est refusé et tracé", async () => {
    const { tool, state } = writeTool();
    const { base, journal } = setup({ limits: { "demo.write": { perMinute: 2, perHour: 100 } } });
    const registry = new ToolRegistry().register(tool);
    const statuses: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      statuses.push(
        (await registry.execute(toolCall("demo_write", { n: i }), [grant("demo.write")], base))
          .status,
      );
    }
    expect(statuses).toEqual(["ok", "ok", "denied"]);
    expect(state.executed).toBe(2);
    expect(journal.rows.at(-1)?.status).toBe("rate_limited");
  });

  it("interrupteur : un outil désactivé n'est pas exécuté", async () => {
    const { tool, state } = writeTool();
    const { base } = setup({
      limits: { "demo.write": { perMinute: 5, perHour: 50, enabled: false } },
    });
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write")], base);
    expect(outcome.status).toBe("denied");
    expect(state.executed).toBe(0);
  });

  it("fermé par défaut : si le journal est indisponible, rien n'est exécuté", async () => {
    const { tool, state } = writeTool();
    const { base } = setup();
    const broken = {
      ...base,
      journal: {
        begin: async () => {
          throw new Error("base injoignable");
        },
        finish: async () => undefined,
        denied: async () => undefined,
      },
    };
    const outcome = await new ToolRegistry()
      .register(tool)
      .execute(toolCall("demo_write", { n: 1 }), [grant("demo.write")], broken);
    expect(outcome.status).toBe("error");
    expect(state.executed).toBe(0);
  });

  it("outil inconnu, non autorisé ou arguments invalides : refusés et journalisés", async () => {
    const { tool } = writeTool();
    const { base, journal } = setup();
    const registry = new ToolRegistry().register(tool);
    expect((await registry.execute(toolCall("inconnu", {}), [], base)).status).toBe("error");
    expect((await registry.execute(toolCall("demo_write", { n: 1 }), [], base)).status).toBe(
      "denied",
    );
    expect(
      (await registry.execute(toolCall("demo_write", { n: "x" }), [grant("demo.write")], base))
        .status,
    ).toBe("error");
    expect(journal.rows.map((r) => r.status)).toEqual(["error", "denied", "error"]);
  });

  it("les outils intégrés d'écriture ont tous une simulation", () => {
    for (const tool of createBuiltinToolRegistry().list()) {
      if (tool.effect === "write") expect(tool.dryRun, tool.name).toBeTypeOf("function");
    }
  });

  it("aucun code hors du registre n'appelle directement tool.execute(", () => {
    const root = join(__dirname, "../../");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "dist" || name === ".next") continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !path.endsWith("tools/registry.ts")) {
          if (/\btool\.execute\(/.test(readFileSync(path, "utf8"))) offenders.push(path);
        }
      }
    };
    for (const dir of ["packages", "apps"]) walk(join(root, dir));
    expect(offenders).toEqual([]);
  });
});
