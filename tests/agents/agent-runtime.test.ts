import { AIEngine } from "@primeo/ai-engine";
import {
  bootstrapDirectors,
  createMemoryToolJournal,
  buildSystemPrompt,
  createBuiltinToolRegistry,
  DIRECTOR_BLUEPRINTS,
  instructionTemplates,
  invokeAgent,
  PERSONALITY_LIBRARY,
  quarterPeriod,
  ToolRegistry,
  type ToolGrant,
} from "@primeo/agent-system";
import { agentCreateSchema, type AgentCreateInput } from "@primeo/shared";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { join } from "node:path";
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

const ALL_GRANTS: ToolGrant[] = [
  { capability: "database.query", authorizationLevel: 1 },
  { capability: "files.read", authorizationLevel: 1 },
  { capability: "tasks.create", authorizationLevel: 1 },
  { capability: "memory.save", authorizationLevel: 1 },
  { capability: "decisions.propose", authorizationLevel: 1 },
];

describe("registre d'outils", () => {
  const registry = createBuiltinToolRegistry();
  const context = () => {
    const { services, calls } = fakeServices();
    return {
      calls,
      context: {
        agentId: AGENT_ID,
        missionId: null,
        conversationId: null,
        services,
        journal: createMemoryToolJournal(),
      },
    };
  };

  it("décrit chaque outil : nom, description, entrée, sortie, effet, capacité", () => {
    const described = registry.describe();
    expect(described.map((tool) => tool.name).sort()).toEqual([
      "consult_agent",
      "create_task",
      "database_query",
      "delegate_mission",
      "generate_report",
      "get_mission_report",
      "get_workflow_result",
      "http_fetch",
      "list_subordinates",
      "list_workflows",
      "mcp_act",
      "mcp_list_tools",
      "mcp_read",
      "mission_exchange",
      "propose_decision",
      "raise_alert",
      "raise_blocker",
      "read_file",
      "review_mission_result",
      "run_workflow",
      "save_memory",
      "search_knowledge",
      "send_notification",
      "submit_mission_result",
      "zoho_create_record",
      "zoho_list_invoices",
      "zoho_search",
    ]);
    for (const tool of described) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.inputSchema).toMatchObject({ type: "object" });
      expect(tool.outputSchema).toMatchObject({ type: "object" });
    }
    expect(described.find((tool) => tool.name === "create_task")?.effect).toBe("write");
  });

  it("n'expose au modèle que les outils autorisés (moindre privilège)", () => {
    const grants: ToolGrant[] = [{ capability: "database.query", authorizationLevel: 1 }];
    expect(registry.definitionsFor(grants).map((tool) => tool.name)).toEqual(["database_query"]);
    expect(registry.definitionsFor([])).toEqual([]);
  });

  it("refuse un outil non autorisé, inconnu, ou aux arguments invalides — sans jamais lever", async () => {
    const { context: ctx, calls } = context();
    const denied = await registry.execute(toolCall("create_task", { title: "Tâche" }), [], ctx);
    expect(denied.status).toBe("denied");
    const unknown = await registry.execute(toolCall("rm_rf", {}), ALL_GRANTS, ctx);
    expect(unknown.status).toBe("error");
    const invalid = await registry.execute(
      toolCall("database_query", { dataset: "secrets" }),
      ALL_GRANTS,
      ctx,
    );
    expect(invalid).toMatchObject({ status: "error" });
    const broken = await registry.execute(
      { id: "1", name: "database_query", arguments: null, rawArguments: "{oops" },
      ALL_GRANTS,
      ctx,
    );
    expect(broken.status).toBe("error");
    expect(calls).toHaveLength(0);
  });

  it("database_query : liste blanche de jeux et de filtres", async () => {
    const { context: ctx, calls } = context();
    const ok = await registry.execute(
      toolCall("database_query", { dataset: "missions", filters: { status: "in_progress" } }),
      ALL_GRANTS,
      ctx,
    );
    expect(ok).toMatchObject({ status: "ok", output: { count: 1, dataset: "missions" } });
    expect(calls[0]?.input).toMatchObject({ dataset: "missions", limit: 20 });
    const bad = await registry.execute(
      toolCall("database_query", { dataset: "missions", filters: { "id; drop table": "1" } }),
      ALL_GRANTS,
      ctx,
    );
    expect(bad).toMatchObject({ status: "error" });
    expect(calls).toHaveLength(1);
  });

  it("outil d'écriture + autonomie ≥ 2 : soumis à validation au lieu d'être exécuté", async () => {
    const { context: ctx, calls } = context();
    const outcome = await registry.execute(
      toolCall("create_task", { title: "Relancer les impayés" }),
      [{ capability: "tasks.create", authorizationLevel: 2 }],
      ctx,
    );
    expect(outcome.status).toBe("pending_approval");
    expect(calls.map((c) => c.name)).toEqual(["requestApproval"]);
    expect(calls[0]?.input).toMatchObject({ capability: "tasks.create", level: 2 });
  });

  it("outil d'écriture + autonomie 1 : exécuté", async () => {
    const sent: unknown[] = [];
    const { services } = fakeServices({
      sendNotification: async (input) => {
        sent.push(input);
        return { recipients: 1 };
      },
    });
    const outcome = await registry.execute(
      toolCall("send_notification", { title: "Alerte", body: "Un point à signaler" }),
      [{ capability: "notifications.send", authorizationLevel: 1 }],
      {
        agentId: AGENT_ID,
        missionId: null,
        conversationId: null,
        services,
        journal: createMemoryToolJournal(),
      },
    );
    expect(outcome).toMatchObject({ status: "ok" });
    expect(sent).toHaveLength(1);
  });

  it("P61 — plancher de l'outil : create_task n'est jamais autonome, même si le niveau 1 est accordé", async () => {
    const { context: ctx, calls } = context();
    const outcome = await registry.execute(
      toolCall("create_task", { title: "Relancer les impayés", priority: "high" }),
      [{ capability: "tasks.create", authorizationLevel: 1 }],
      ctx,
    );
    expect(outcome).toMatchObject({ status: "pending_approval" });
    expect(calls.map((c) => c.name)).toEqual(["requestApproval"]);
    expect(calls[0]?.input).toMatchObject({ level: 2, recommendationSource: "simulation" });
  });

  it("vérifie le contrat de sortie et convertit les exceptions en erreurs lisibles", async () => {
    const { context: ctx } = context();
    const custom = new ToolRegistry().register({
      name: "mauvais_outil",
      capability: "x.y",
      title: "Mauvais",
      description: "Retourne une sortie non conforme.",
      effect: "read",
      input: z.object({}),
      output: z.object({ n: z.number() }),
      execute: async () => ({ n: "pas un nombre" }) as never,
    });
    const outcome = await custom.execute(
      toolCall("mauvais_outil", {}),
      [{ capability: "x.y", authorizationLevel: 1 }],
      ctx,
    );
    expect(outcome).toMatchObject({ status: "error", message: expect.stringContaining("contrat") });
    const failing = new ToolRegistry().register({
      name: "outil_casse",
      capability: "x.z",
      title: "Cassé",
      description: "Lève une exception quelconque.",
      effect: "read",
      input: z.object({}),
      output: z.object({}),
      execute: async () => {
        throw new Error("Boum");
      },
    });
    expect(
      await failing.execute(
        toolCall("outil_casse", {}),
        [{ capability: "x.z", authorizationLevel: 1 }],
        ctx,
      ),
    ).toMatchObject({ status: "error", message: "Boum" });
  });

  it("refuse les doublons et les noms invalides à l'enregistrement", () => {
    const registry2 = createBuiltinToolRegistry();
    expect(() => registry2.register(registry2.get("read_file")!)).toThrow(/déjà enregistré/);
    expect(() =>
      new ToolRegistry().register({ ...registry2.get("read_file")!, name: "Nom Invalide" }),
    ).toThrow(/invalide/);
  });
});

describe("prompt système", () => {
  const base = {
    displayName: "Directeur financier IA",
    title: "Directeur financier",
    departmentName: "Direction financière",
    personality: "Rigoureux.",
    systemInstructions: "Tu pilotes la finance.",
    responsibilities: ["Suivre la trésorerie"],
    autonomyLevel: 2 as const,
  };

  it("assemble identité, personnalité, style, instructions, responsabilités, autonomie et outils", () => {
    const preview = buildSystemPrompt({
      ...base,
      behavior: { tone: "direct", formality: "tu", customRules: ["Toujours chiffrer en euros."] },
      tools: [{ name: "database_query", description: "Lit les données." }],
    });
    expect(preview.sections.map((s) => s.id)).toEqual([
      "identity",
      "personality",
      "style",
      "instructions",
      "responsibilities",
      "autonomy",
      "tools",
    ]);
    expect(preview.prompt).toContain(
      "Tu es Directeur financier IA, Directeur financier de la Direction financière",
    );
    expect(preview.prompt).toContain("Tutoie ton interlocuteur.");
    expect(preview.prompt).toContain("Toujours chiffrer en euros.");
    expect(preview.prompt).toContain("validée par le PDG");
    expect(preview.prompt).toContain("- database_query : Lit les données.");
    expect(preview.estimatedTokens).toBeGreaterThan(100);
  });

  it("applique des valeurs par défaut sûres et signale l'absence d'outils", () => {
    const preview = buildSystemPrompt({
      ...base,
      personality: null,
      responsibilities: [],
      autonomyLevel: 3,
    });
    expect(preview.prompt).toContain("Vouvoie ton interlocuteur.");
    expect(preview.prompt).toContain("Réponds en français.");
    expect(preview.prompt).toContain("Aucun outil ne t'est autorisé");
    expect(preview.sections.some((s) => s.id === "personality")).toBe(false);
    expect(preview.prompt).toContain("le PDG décide et agit");
  });

  it("les réglages fins modifient réellement le prompt", () => {
    const concise = buildSystemPrompt({ ...base, behavior: { verbosity: "concise" } }).prompt;
    const detailed = buildSystemPrompt({ ...base, behavior: { verbosity: "detailed" } }).prompt;
    expect(concise).not.toBe(detailed);
    expect(concise).toContain("concise");
    expect(detailed).toContain("détaillées");
  });
});

describe("invocation d'un agent", () => {
  const ports = (
    engine: ReturnType<typeof scriptedEngine>["engine"],
    agent = makeAgent(),
    grants = ALL_GRANTS,
  ) => {
    const rt = fakeRuntime();
    const svc = fakeServices();
    return {
      rt,
      svc,
      ports: {
        getAgent: async (id: string) => (id === AGENT_ID ? agent : null),
        getGrants: async () => grants,
        listMemory: async () => [
          {
            id: "00000000-0000-4000-8000-0000000000aa",
            agentId: AGENT_ID,
            kind: "decision" as const,
            scope: "long_term" as const,
            content: "Budget Q2 gelé jusqu'à nouvel ordre.",
            importance: 5,
            source: "manual",
            createdAt: "2027-01-02T00:00:00.000Z",
            summarizedInto: null,
            coversFrom: null,
            coversTo: null,
            sourceCount: null,
          },
        ],
        runtime: rt.runtime,
        engine,
        registry: createBuiltinToolRegistry(),
        services: svc.services,
      },
    };
  };

  it("construit le contexte complet, appelle le modèle configuré, enregistre et trace", async () => {
    const { engine, requests } = scriptedEngine([() => ({ text: "Voici la situation." })]);
    const { ports: p, rt } = ports(engine);
    const result = await invokeAgent(
      p,
      { agentId: AGENT_ID, message: "Où en est-on ?", missionId: MISSION_ID },
      { now: new Date("2027-02-01T10:00:00Z") },
    );

    expect(result).toMatchObject({
      reply: "Voici la situation.",
      model: "anthropic/claude-sonnet-5-5",
      rounds: 1,
      finishReason: "stop",
      usage: { inputTokens: 100, outputTokens: 20 },
      memoryEntriesUsed: 1,
    });
    const request = requests[0]!;
    expect(request.model).toBe("claude-sonnet-5-5");
    expect(request.system).toContain("Tu pilotes la finance de Primeo");
    expect(request.system).toContain("Budget Q2 gelé");
    expect(request.system).toContain("M-2027-000001 — Préparer le budget");
    expect(request.system).toContain("2027-02-01");
    expect(request.tools?.map((t) => t.name).sort()).toEqual([
      "create_task",
      "database_query",
      "propose_decision",
      "read_file",
      "save_memory",
    ]);
    expect(request.messages).toEqual([{ role: "user", content: "Où en est-on ?" }]);

    // Persistance : conversation de mission, 2 messages, usage, journal d'activité.
    expect(rt.conversations).toEqual([{ id: result.conversationId, missionId: MISSION_ID }]);
    expect(rt.messages.map((m) => [m.senderType, m.content])).toEqual([
      ["user", "Où en est-on ?"],
      ["agent", "Voici la situation."],
    ]);
    expect(rt.messages[1]?.metadata).toMatchObject({
      model: "anthropic/claude-sonnet-5-5",
      configVersion: 3,
    });
    expect(rt.usage).toEqual([
      expect.objectContaining({
        agentId: AGENT_ID,
        missionId: MISSION_ID,
        succeeded: true,
        inputTokens: 100,
      }),
    ]);
    expect(rt.events.map((e) => e.action)).toEqual([
      "agent.message_sent",
      "agent.mission_executed",
    ]);
  });

  it("reprend les échanges précédents d'une conversation", async () => {
    const { engine, requests } = scriptedEngine([
      () => ({ text: "Premier." }),
      () => ({ text: "Second." }),
    ]);
    const { ports: p } = ports(engine);
    const first = await invokeAgent(p, { agentId: AGENT_ID, message: "Un" });
    await invokeAgent(p, {
      agentId: AGENT_ID,
      message: "Deux",
      conversationId: first.conversationId,
    });
    expect(requests[1]?.messages).toEqual([
      { role: "user", content: "Un" },
      { role: "assistant", content: "Premier." },
      { role: "user", content: "Deux" },
    ]);
  });

  it("exécute les outils demandés puis renvoie leur résultat au modèle", async () => {
    const { engine, requests } = scriptedEngine([
      () => ({ toolCalls: [toolCall("database_query", { dataset: "missions" })] }),
      (request) => {
        const last = request.messages.at(-1);
        return { text: `Résultat : ${last && "content" in last ? last.content : ""}` };
      },
    ]);
    const { ports: p, rt, svc } = ports(engine);
    const result = await invokeAgent(p, { agentId: AGENT_ID, message: "Liste les missions" });
    expect(result.rounds).toBe(2);
    expect(result.reply).toContain("Préparer le budget");
    expect(result.toolCalls).toEqual([
      expect.objectContaining({ tool: "database_query", status: "ok" }),
    ]);
    expect(svc.calls[0]?.name).toBe("queryDataset");
    expect(requests[1]?.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    expect(rt.usage).toHaveLength(2);
    expect(rt.events.map((e) => e.action)).toEqual(["agent.tool_called", "agent.message_sent"]);
    expect(rt.events[0]).toMatchObject({ outcome: "success", capability: "database.query" });
  });

  it("autonomie 2 : l'écriture devient une demande de validation, tracée comme telle", async () => {
    const { engine } = scriptedEngine([
      () => ({ toolCalls: [toolCall("create_task", { title: "Relancer les impayés" })] }),
      () => ({ text: "J'ai soumis la tâche à votre validation." }),
    ]);
    const grants: ToolGrant[] = [{ capability: "tasks.create", authorizationLevel: 2 }];
    const { ports: p, rt, svc } = ports(engine, makeAgent({ autonomyLevel: 2 }), grants);
    const result = await invokeAgent(p, { agentId: AGENT_ID, message: "Relance les impayés" });
    expect(result.toolCalls[0]?.status).toBe("pending_approval");
    expect(svc.calls.map((c) => c.name)).toEqual(["requestApproval"]);
    expect(rt.events[0]).toMatchObject({
      action: "agent.tool_called",
      outcome: "pending_approval",
    });
  });

  it("borne la boucle d'outils", async () => {
    const { engine } = scriptedEngine([
      () => ({ toolCalls: [toolCall("database_query", { dataset: "agents" })] }),
    ]);
    const { ports: p } = ports(engine);
    const result = await invokeAgent(p, { agentId: AGENT_ID, message: "Boucle" }, { maxRounds: 3 });
    expect(result.rounds).toBe(3);
    expect(result.finishReason).toBe("max_rounds");
    expect(result.reply).toContain("trop d'appels d'outils");
  });

  it("refuse un agent inconnu, inactif, une mission inconnue ou un fournisseur non configuré", async () => {
    const { engine } = scriptedEngine([() => ({ text: "x" })]);
    const { ports: p, rt } = ports(engine);
    await expect(
      invokeAgent(p, { agentId: "00000000-0000-4000-8000-00000000dead", message: "x" }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      invokeAgent(ports(engine, makeAgent({ status: "paused" })).ports, {
        agentId: AGENT_ID,
        message: "x",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      invokeAgent(p, {
        agentId: AGENT_ID,
        message: "x",
        missionId: "99999999-9999-4999-8999-999999999999",
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    // Aucun fournisseur configuré du tout : refus clair (sinon l'agent bascule sur un autre fournisseur).
    const noProvider = new AIEngine();
    await expect(
      invokeAgent(ports(noProvider).ports, { agentId: AGENT_ID, message: "x" }),
    ).rejects.toMatchObject({ code: "dependency_unavailable" });
    expect(rt.messages).toHaveLength(0);
  });

  it("en cas d'échec du fournisseur : trace l'échec (usage + activité) et lève une erreur claire", async () => {
    const { AIProviderError } = await import("@primeo/ai-engine");
    const { engine } = scriptedEngine([
      () => {
        throw new AIProviderError({ provider: "anthropic", kind: "server", message: "panne" });
      },
    ]);
    const { ports: p, rt } = ports(engine);
    await expect(invokeAgent(p, { agentId: AGENT_ID, message: "Bonjour" })).rejects.toMatchObject({
      code: "dependency_unavailable",
    });
    expect(rt.usage[0]).toMatchObject({ succeeded: false, errorCode: "server" });
    expect(rt.events.at(-1)).toMatchObject({ action: "agent.invoked", outcome: "failed" });
    // Le message du PDG est conservé : rien n'est perdu.
    expect(rt.messages.map((m) => m.senderType)).toEqual(["user"]);
  });
});

describe("amorçage des 7 directions", () => {
  const DEPARTMENTS = [
    "direction-generale",
    "administration-rh",
    "finance-comptabilite",
    "commercial-partenariats",
    "marketing-communication",
    "operations-experience",
    "technique-si",
  ];
  const CAPABILITIES = [
    "database.query",
    "files.read",
    "tasks.create",
    "memory.save",
    "decisions.propose",
    "agents.consult",
  ];
  const departments = DEPARTMENTS.map((slug, i) => ({
    id: `10000000-0000-4000-8000-00000000000${i}`,
    slug,
    name: `Direction ${slug}`,
  }));
  const dep = (i: number) => departments[i]!.id;
  const capabilities = CAPABILITIES.map((slug, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    slug,
  }));
  const idOf = (slug: string) => capabilities.find((c) => c.slug === slug)!.id;

  it("couvre exactement les 7 directions de database/seeds et les capacités de la migration 2500", () => {
    const seed = readFileSync(
      join(import.meta.dirname, "../../database/seeds/001_departments.sql"),
      "utf8",
    );
    for (const slug of DEPARTMENTS) expect(seed).toContain(`'${slug}'`);
    expect(DIRECTOR_BLUEPRINTS.map((b) => b.departmentSlug)).toEqual(DEPARTMENTS);
    const migration = ["20261127002500_agent_runtime.sql", "20261127002600_conversations.sql"]
      .map((file) =>
        readFileSync(join(import.meta.dirname, "../../database/migrations", file), "utf8"),
      )
      .join("\n");
    for (const slug of CAPABILITIES) expect(migration).toContain(`'${slug}'`);
  });

  it("chaque directeur a personnalité, instructions, objectifs, outils et responsabilités cohérents", () => {
    const personalities = new Set(PERSONALITY_LIBRARY.map((p) => p.id));
    for (const blueprint of DIRECTOR_BLUEPRINTS) {
      expect(personalities.has(blueprint.personalityId)).toBe(true);
      expect(blueprint.instructions.length).toBeGreaterThan(400);
      expect(blueprint.objectives.length).toBeGreaterThanOrEqual(3);
      expect(blueprint.responsibilities.length).toBeGreaterThanOrEqual(4);
      for (const tool of blueprint.tools) expect(CAPABILITIES).toContain(tool.capability);
    }
    expect(new Set(DIRECTOR_BLUEPRINTS.map((b) => b.displayName)).size).toBe(7);
  });

  function ports(existing: { departmentId: string; kind: string; status: string }[] = []) {
    const created: AgentCreateInput[] = [];
    return {
      created,
      ports: {
        departments: async () => departments,
        capabilities: async () => capabilities,
        agents: async () => existing,
        createAgent: async (input: AgentCreateInput) => {
          created.push(input);
          return { id: `a${created.length}`, displayName: input.displayName };
        },
      },
    };
  }

  it("crée 7 directeurs valides (schéma de création) avec les objectifs du trimestre", async () => {
    const { ports: p, created } = ports();
    const report = await bootstrapDirectors(p, { now: new Date("2027-05-14T00:00:00Z") });
    expect(report.created).toHaveLength(7);
    expect(report.skipped).toEqual([]);
    expect(report.failed).toEqual([]);
    for (const input of created) {
      expect(agentCreateSchema.safeParse(input).success).toBe(true);
      expect(input.objectives?.[0]).toMatchObject({
        periodStart: "2027-04-01",
        periodEnd: "2027-06-30",
      });
      expect(input.tools?.length).toBe(6);
    }
    const finance = created.find((c) => c.displayName === "Directeur financier IA")!;
    expect(finance.autonomyLevel).toBe(3);
    expect(
      finance.tools?.find((t) => t.capabilityId === idOf("tasks.create"))?.authorizationLevel,
    ).toBe(2);
  });

  it("est idempotent : une direction qui a déjà un directeur n'est jamais touchée", async () => {
    const { ports: p, created } = ports([
      { departmentId: dep(2), kind: "director", status: "active" },
      { departmentId: dep(3), kind: "director", status: "paused" },
      { departmentId: dep(4), kind: "director", status: "retired" },
      { departmentId: dep(5), kind: "specialist", status: "active" },
    ]);
    const report = await bootstrapDirectors(p);
    expect(report.skipped.map((s) => s.slug).sort()).toEqual([
      "directeur-commercial",
      "directeur-financier",
    ]);
    expect(report.created).toHaveLength(5);
    expect(created).toHaveLength(5);
  });

  it("signale les prérequis manquants au lieu de créer à moitié", async () => {
    const base = ports();
    const report = await bootstrapDirectors({
      ...base.ports,
      departments: async () => departments.filter((d) => d.slug !== "technique-si"),
      capabilities: async () => capabilities.filter((c) => c.slug !== "memory.save"),
    });
    expect(report.created).toHaveLength(0);
    expect(report.failed).toHaveLength(7);
    expect(report.failed.find((f) => f.slug === "directeur-technique")?.reason).toContain(
      "introuvable",
    );
    expect(report.failed.find((f) => f.slug === "directeur-general")?.reason).toContain(
      "memory.save",
    );
  });

  it("une erreur sur un directeur n'empêche pas les autres", async () => {
    const base = ports();
    let n = 0;
    const report = await bootstrapDirectors({
      ...base.ports,
      createAgent: async (input) => {
        n += 1;
        if (n === 2) throw new Error("Conflit");
        return { id: `a${n}`, displayName: input.displayName };
      },
    });
    expect(report.created).toHaveLength(6);
    expect(report.failed).toEqual([{ slug: "directeur-rh", reason: "Conflit" }]);
  });

  it("quarterPeriod : bornes du trimestre civil", () => {
    expect(quarterPeriod(new Date("2027-01-15T00:00:00Z"))).toEqual({
      start: "2027-01-01",
      end: "2027-03-31",
    });
    expect(quarterPeriod(new Date("2027-12-31T23:00:00Z"))).toEqual({
      start: "2027-10-01",
      end: "2027-12-31",
    });
  });
});

describe("bibliothèque de modèles", () => {
  it("fournit des personnalités et instructions intégrées, identifiables et sans doublon", () => {
    const templates = instructionTemplates();
    expect(templates.filter((t) => t.kind === "personality")).toHaveLength(
      PERSONALITY_LIBRARY.length,
    );
    expect(templates.filter((t) => t.kind === "instructions")).toHaveLength(8);
    expect(new Set(templates.map((t) => `${t.kind}:${t.id}`)).size).toBe(templates.length);
    expect(templates.every((t) => t.builtin && t.content.length > 50)).toBe(true);
  });
});
