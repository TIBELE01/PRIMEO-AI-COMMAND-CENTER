import type {
  AccessStore,
  AgentMemoryStore,
  AgentRuntimeStore,
  AgentStore,
  AgentTemplateStore,
} from "@primeo/integrations/supabase";
import type { AgentTemplate } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import {
  AGENT_ID,
  fakeRuntime,
  fakeServices,
  makeAgent,
  scriptedEngine,
  toolCall,
} from "../../agents/runtime-fakes";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const UNKNOWN_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const DEPARTMENT_IDS = Array.from(
  { length: 7 },
  (_, i) => `10000000-0000-4000-8000-00000000000${i}`,
);
const DEPARTMENT_SLUGS = [
  "direction-generale",
  "administration-rh",
  "finance-comptabilite",
  "commercial-partenariats",
  "marketing-communication",
  "operations-experience",
  "technique-si",
];
const CAPABILITY_SLUGS = [
  "database.query",
  "files.read",
  "tasks.create",
  "memory.save",
  "decisions.propose",
  "agents.consult",
];

describe("API — exécution des agents (invocation, outils, prompts, modèles, amorçage)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const env = parseApiEnv({
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  });
  const as = async (userId: string) => ({ authorization: `Bearer ${await auth.token(userId)}` });
  const pdg = () => as(EXECUTIVE_ID);
  const observer = () => as(OBSERVER_ID);

  const rt = fakeRuntime();
  const svc = fakeServices();
  const scripted = scriptedEngine([
    () => ({ toolCalls: [toolCall("database_query", { dataset: "missions" })] }),
    () => ({ text: "Voici l'état des missions." }),
  ]);
  const created: unknown[] = [];
  const activityQueries: unknown[] = [];
  const custom: AgentTemplate[] = [];
  const memorySaved: unknown[] = [];

  const agentStore = {
    get: async (id: string) => (id === AGENT_ID ? makeAgent() : null),
    listTools: async () => [],
    list: async () => [],
    listDepartments: async () =>
      DEPARTMENT_SLUGS.map((slug, i) => ({
        id: DEPARTMENT_IDS[i]!,
        slug,
        name: slug,
        description: null,
      })),
    listCapabilities: async () =>
      CAPABILITY_SLUGS.map((slug, i) => ({
        id: `00000000-0000-4000-8000-00000000000${i}`,
        slug,
        name: slug,
        category: "x",
        description: "d",
        defaultAuthorizationLevel: 1 as const,
        isEnabled: true,
      })),
    create: async (input: { displayName: string }) => {
      created.push(input);
      return makeAgent({ displayName: input.displayName });
    },
    listActivity: async (_id: string, query: unknown) => {
      activityQueries.push(query);
      return {
        items: [
          {
            id: 9,
            occurredAt: "2027-01-01T00:00:00.000Z",
            action: "agent.tool_called",
            outcome: "success",
            entityType: "tool",
            entityId: null,
          },
        ],
        nextBefore: 9,
      };
    },
  } as unknown as AgentStore;

  const runtimeStore = {
    ...rt.runtime,
    getGrants: async () => [
      { capability: "database.query", authorizationLevel: 1 as const },
      { capability: "tasks.create", authorizationLevel: 1 as const },
    ],
    queryDataset: svc.services.queryDataset,
    readFileText: svc.services.readFileText,
    createMission: svc.services.createMission,
    requestApproval: svc.services.requestApproval,
    safeguardCheck: async () => ({ allowed: true }),
    outputRules: async () => [],
    recordOutputValidation: async () => undefined,
    reportQuotaViolation: async () => undefined,
  } as unknown as AgentRuntimeStore;

  const templateStore: AgentTemplateStore = {
    async list(kind) {
      return custom.filter((t) => !kind || t.kind === kind);
    },
    async create(input) {
      const template: AgentTemplate = {
        id: `70000000-0000-4000-8000-00000000000${custom.length}`,
        kind: input.kind,
        name: input.name,
        description: input.description ?? null,
        content: input.content,
        builtin: false,
        behavior: null,
      };
      custom.push(template);
      return template;
    },
    async remove(id) {
      const index = custom.findIndex((t) => t.id === id);
      if (index < 0) return false;
      custom.splice(index, 1);
      return true;
    },
  };

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await buildApp(env, {
      verifyAccessToken: auth.verifyAccessToken,
      loadUserProfile: auth.loadUserProfile,
      createAccessStore: (token: string) =>
        ({
          async myPermissions() {
            return decodeJwt(token).sub === EXECUTIVE_ID
              ? ["agents.read", "agents.manage", "agents.invoke"]
              : ["agents.read"];
          },
        }) as unknown as AccessStore,
      createAgentStore: () => agentStore,
      createAgentMemoryStore: () =>
        ({
          listLive: async () => [],
          add: async (_id: string, input: unknown) => {
            memorySaved.push(input);
            return { id: "55555555-5555-4555-8555-555555555555" };
          },
        }) as unknown as AgentMemoryStore,
      createAgentRuntimeStore: () => runtimeStore,
      createAgentTemplateStore: () => templateStore,
      aiEngine: scripted.engine,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- lecture libre des corps de réponse
  const json = (response: { json(): unknown }) => response.json() as Record<string, any>;

  it("exige l'authentification et les bonnes permissions", async () => {
    expect((await app.inject({ method: "GET", url: "/agents/tools" })).statusCode).toBe(401);
    const invoke = await app.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/invoke`,
      headers: await observer(),
      payload: { message: "Bonjour" },
    });
    expect(invoke.statusCode).toBe(403);
    for (const [method, url] of [
      ["POST", "/agents/bootstrap"],
      ["POST", "/agents/templates"],
    ] as const) {
      const response = await app.inject({
        method,
        url,
        headers: await observer(),
        payload: { kind: "personality", name: "x", content: "y" },
      });
      expect(response.statusCode).toBe(403);
    }
  });

  it("GET /agents/tools : le registre décrit chaque outil", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/agents/tools",
      headers: await observer(),
    });
    expect(response.statusCode).toBe(200);
    const tools = json(response).items as { name: string; effect: string; inputSchema: unknown }[];
    expect(tools.map((t) => t.name)).toContain("database_query");
    expect(tools.find((t) => t.name === "create_task")?.effect).toBe("write");
    expect(tools.every((t) => typeof t.inputSchema === "object")).toBe(true);
  });

  it("POST /agents/:id/invoke : contexte, outil, réponse enregistrée et tracée", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/agents/${AGENT_ID}/invoke`,
      headers: await pdg(),
      payload: { message: "Où en sont les missions ?" },
    });
    expect(response.statusCode).toBe(200);
    expect(json(response)).toMatchObject({
      reply: "Voici l'état des missions.",
      rounds: 2,
      model: "anthropic/claude-sonnet-5-5",
      toolCalls: [{ tool: "database_query", status: "ok" }],
    });
    expect(scripted.requests[0]?.system).toContain("Tu pilotes la finance de Primeo");
    expect(rt.messages.map((m) => m.senderType)).toEqual(["user", "agent"]);
    expect(rt.events.map((e) => e.action)).toEqual(["agent.tool_called", "agent.message_sent"]);
    expect(rt.usage).toHaveLength(2);

    const messages = await app.inject({
      method: "GET",
      url: `/agents/${AGENT_ID}/conversations/${json(response).conversationId}/messages`,
      headers: await observer(),
    });
    expect(json(messages).items.map((m: { senderType: string }) => m.senderType)).toEqual([
      "user",
      "agent",
    ]);
  });

  it("invoke : valide le corps, 404 pour un agent inconnu", async () => {
    const post = async (url: string, payload: unknown) =>
      app.inject({ method: "POST", url, headers: await pdg(), payload: payload as never });
    expect((await post(`/agents/${AGENT_ID}/invoke`, { message: "  " })).statusCode).toBe(400);
    expect((await post(`/agents/${AGENT_ID}/invoke`, {})).statusCode).toBe(400);
    expect((await post(`/agents/${UNKNOWN_ID}/invoke`, { message: "Bonjour" })).statusCode).toBe(
      404,
    );
  });

  it("aperçu du prompt : valeurs en cours d'édition et agent enregistré", async () => {
    const draft = await app.inject({
      method: "POST",
      url: "/agents/prompt-preview",
      headers: await observer(),
      payload: {
        displayName: "Test IA",
        title: "Testeur",
        systemInstructions: "Tu testes.",
        behavior: { tone: "warm", customRules: ["Cite tes sources."] },
        toolSlugs: ["database.query"],
        autonomyLevel: 1,
      },
    });
    expect(draft.statusCode).toBe(200);
    expect(json(draft).prompt).toContain("Tu es Test IA, Testeur");
    expect(json(draft).prompt).toContain("Cite tes sources.");
    expect(json(draft).prompt).toContain("- database_query :");
    expect(json(draft).prompt).not.toContain("create_task");

    const saved = await app.inject({
      method: "GET",
      url: `/agents/${AGENT_ID}/prompt`,
      headers: await observer(),
    });
    expect(json(saved).prompt).toContain("Tu pilotes la finance de Primeo");
    expect(json(saved).sections.map((s: { id: string }) => s.id)).toContain("autonomy");
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/agents/${UNKNOWN_ID}/prompt`,
          headers: await pdg(),
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/agents/prompt-preview",
          headers: await pdg(),
          payload: { displayName: "", title: "x", systemInstructions: "" },
        })
      ).statusCode,
    ).toBe(400);
  });

  it("bibliothèque : modèles intégrés + modèles du PDG (création, filtre, suppression)", async () => {
    const list = async (query = "") =>
      json(
        await app.inject({
          method: "GET",
          url: `/agents/templates${query}`,
          headers: await observer(),
        }),
      ).items as AgentTemplate[];
    const builtin = await list();
    expect(builtin.filter((t) => t.kind === "personality").length).toBeGreaterThanOrEqual(8);
    expect(builtin.every((t) => t.builtin)).toBe(true);

    const created1 = await app.inject({
      method: "POST",
      url: "/agents/templates",
      headers: await pdg(),
      payload: { kind: "personality", name: "Mon style", content: "Direct et chaleureux." },
    });
    expect(created1.statusCode).toBe(201);
    expect(
      (await list("?kind=personality")).some((t) => t.name === "Mon style" && !t.builtin),
    ).toBe(true);
    expect((await list("?kind=instructions")).some((t) => t.name === "Mon style")).toBe(false);

    expect(
      (
        await app.inject({
          method: "POST",
          url: "/agents/templates",
          headers: await pdg(),
          payload: { kind: "personality", name: "", content: "x" },
        })
      ).statusCode,
    ).toBe(400);
    const id = json(created1).id as string;
    expect(
      (await app.inject({ method: "DELETE", url: `/agents/templates/${id}`, headers: await pdg() }))
        .statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: "DELETE", url: `/agents/templates/${id}`, headers: await pdg() }))
        .statusCode,
    ).toBe(404);
    // Un modèle intégré (identifiant non UUID) ne se supprime pas.
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: "/agents/templates/stratege",
          headers: await pdg(),
        })
      ).statusCode,
    ).toBe(400);
  });

  it("historique : filtres type / statut / période / curseur transmis à la base", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/agents/${AGENT_ID}/activity?type=tool&outcome=failed&from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z&before=50&limit=10`,
      headers: await observer(),
    });
    expect(response.statusCode).toBe(200);
    expect(json(response)).toMatchObject({
      nextBefore: 9,
      items: [{ action: "agent.tool_called" }],
    });
    expect(activityQueries.at(-1)).toEqual({
      type: "tool",
      outcome: "failed",
      from: "2027-01-01T00:00:00Z",
      to: "2027-02-01T00:00:00Z",
      before: 50,
      limit: 10,
    });
    for (const bad of ["type=inconnu", "outcome=x", "limit=500", "from=hier"]) {
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/agents/${AGENT_ID}/activity?${bad}`,
            headers: await observer(),
          })
        ).statusCode,
      ).toBe(400);
    }
  });

  it("amorçage : crée les 7 directeurs via l'API (agents.manage)", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/agents/bootstrap",
      headers: await pdg(),
    });
    expect(response.statusCode).toBe(200);
    expect(json(response).created).toHaveLength(7);
    expect(json(response).failed).toEqual([]);
    expect(created).toHaveLength(7);
  });
});
