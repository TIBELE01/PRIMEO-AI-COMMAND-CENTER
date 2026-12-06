import {
  createBuiltinToolRegistry,
  invokeAgent,
  resolveSettings,
  safeExcerpt,
  validateOutput,
  type OutputGuard,
  type SafeguardPort,
  type ToolGrant,
} from "@primeo/agent-system";
import { describe, expect, it } from "vitest";
import {
  AGENT_ID,
  fakeRuntime,
  fakeServices,
  makeAgent,
  scriptedEngine,
  toolCall,
} from "./runtime-fakes";

const GRANTS: ToolGrant[] = [
  { capability: "tasks.create", authorizationLevel: 1, constraints: {} },
];

function setup(
  engine: ReturnType<typeof scriptedEngine>["engine"],
  extra: { safeguards?: SafeguardPort; outputs?: OutputGuard },
) {
  const rt = fakeRuntime();
  const recorded: unknown[] = [];
  const outputs: OutputGuard = extra.outputs ?? {
    async validate(subject) {
      const verdict = validateOutput(subject, resolveSettings());
      if (verdict.verdict !== "pass") recorded.push({ subject: subject.subject, verdict });
      return verdict;
    },
  };
  const svc = fakeServices({
    createMission: async () => ({
      id: "33333333-3333-4333-8333-333333333333",
      reference: "M-1",
    }),
  });
  return {
    rt,
    recorded,
    ports: {
      getAgent: async () => makeAgent(),
      getGrants: async () => GRANTS,
      listMemory: async () => [],
      runtime: rt.runtime,
      engine,
      registry: createBuiltinToolRegistry(),
      services: svc.services,
      ...(extra.safeguards ? { safeguards: extra.safeguards } : {}),
      outputs,
    },
  };
}

describe("garde-fous à l'invocation (P67/P68)", () => {
  it("l'arrêt d'urgence empêche tout appel au modèle (forbidden)", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "jamais" })]);
    const { ports } = setup(engine, {
      safeguards: {
        check: async () => ({
          allowed: false,
          code: "kill_switch",
          message: "Agent suspendu par le PDG.",
        }),
      },
    });
    await expect(invokeAgent(ports, { agentId: AGENT_ID, message: "Salut" })).rejects.toMatchObject(
      {
        code: "forbidden",
      },
    );
    expect(requests).toHaveLength(0);
  });

  it("un dépassement de quota est refusé (rate_limited) sans appeler le modèle", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "jamais" })]);
    const { ports } = setup(engine, {
      safeguards: {
        check: async () => ({
          allowed: false,
          code: "quota_calls_per_hour",
          message: "Quota horaire atteint.",
        }),
      },
    });
    await expect(invokeAgent(ports, { agentId: AGENT_ID, message: "Salut" })).rejects.toMatchObject(
      {
        code: "rate_limited",
      },
    );
    expect(requests).toHaveLength(0);
  });

  it("fermé par défaut : un contrôle en panne suspend l'appel", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "jamais" })]);
    const { ports } = setup(engine, {
      safeguards: {
        check: async () => {
          throw new Error("base indisponible");
        },
      },
    });
    await expect(invokeAgent(ports, { agentId: AGENT_ID, message: "Salut" })).rejects.toMatchObject(
      {
        code: "rate_limited",
      },
    );
    expect(requests).toHaveLength(0);
  });

  it("autorise quand le contrôle répond allowed", async () => {
    const { engine } = scriptedEngine([() => ({ text: "ok" })]);
    const { ports } = setup(engine, { safeguards: { check: async () => ({ allowed: true }) } });
    expect((await invokeAgent(ports, { agentId: AGENT_ID, message: "Salut" })).reply).toBe("ok");
  });
});

describe("validation des sorties (P69)", () => {
  it("remplace une réponse qui fuit un secret et n'enregistre jamais l'original", async () => {
    const { engine } = scriptedEngine([
      () => ({ text: "Voici la clé sk-ant-abcdefghijklmnop1234" }),
    ]);
    const { ports, rt, recorded } = setup(engine, {});
    const outcome = await invokeAgent(ports, { agentId: AGENT_ID, message: "La clé ?" });
    expect(outcome.reply).toContain("contrôle qualité");
    expect(outcome.reply).not.toContain("abcdefghijklmnop");
    expect(JSON.stringify(rt.messages)).not.toContain("abcdefghijklmnop");
    expect(recorded).toHaveLength(1);
  });

  it("laisse passer une réponse normale et marque les avertissements", async () => {
    const { engine } = scriptedEngine([() => ({ text: "Rapport prêt. TODO relire." })]);
    const { ports, rt } = setup(engine, {});
    const outcome = await invokeAgent(ports, { agentId: AGENT_ID, message: "Statut ?" });
    expect(outcome.reply).toBe("Rapport prêt. TODO relire.");
    expect(JSON.stringify(rt.messages)).toContain("outputFlagged");
  });

  it("bloque l'outil d'écriture dont les arguments contiennent un secret, sans l'exécuter", async () => {
    let created = 0;
    const { engine } = scriptedEngine([
      () => ({
        toolCalls: [
          toolCall("create_task", {
            title: "Appeler le prestataire",
            description: "Mot de passe : P@ssw0rd-super-secret-123",
          }),
        ],
      }),
      () => ({ text: "Je n'ai pas pu créer la tâche." }),
    ]);
    const { ports } = setup(engine, {});
    ports.services.createMission = async () => {
      created += 1;
      return { id: "33333333-3333-4333-8333-333333333333", reference: "M-1" };
    };
    const outcome = await invokeAgent(ports, { agentId: AGENT_ID, message: "Crée la tâche" });
    expect(created).toBe(0);
    expect(outcome.toolCalls[0]).toMatchObject({ tool: "create_task", status: "denied" });
  });

  it("laisse l'outil suivre son circuit normal quand les arguments sont sains", async () => {
    const { engine } = scriptedEngine([
      () => ({ toolCalls: [toolCall("create_task", { title: "Préparer le budget T1" })] }),
      () => ({ text: "Tâche proposée." }),
    ]);
    const { ports, recorded } = setup(engine, {});
    const outcome = await invokeAgent(ports, { agentId: AGENT_ID, message: "Crée la tâche" });
    // create_task exige une validation (niveau 2) : proposé, mais pas refusé par le contrôle.
    expect(outcome.toolCalls[0]?.status).not.toBe("denied");
    expect(recorded).toHaveLength(0);
  });

  it("l'extrait conservé est masqué", () => {
    expect(
      safeExcerpt({
        surface: "message",
        subject: "message",
        text: "clé sk-ant-abcdefghijklmnop1234",
      }),
    ).not.toContain("abcdefghijklmnop");
  });
});
