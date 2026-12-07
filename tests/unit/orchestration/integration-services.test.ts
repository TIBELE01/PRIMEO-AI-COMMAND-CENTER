import { createBuiltinToolRegistry, evaluateToolPolicy } from "@primeo/agent-system";
import {
  createIntegrationToolServices,
  createWorkflowExecutor,
  type IntegrationConfig,
} from "@primeo/orchestration";
import type { ConnectorJobStore } from "@primeo/integrations/supabase";
import { describe, expect, it, vi } from "vitest";

const RUN = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";

describe("outils d'intégration — registre et périmètre", () => {
  const registry = createBuiltinToolRegistry();
  const names = [
    "list_workflows",
    "run_workflow",
    "get_workflow_result",
    "zoho_search",
    "zoho_list_invoices",
    "zoho_create_record",
    "mcp_list_tools",
    "mcp_read",
    "mcp_act",
  ];

  it("enregistre les neuf outils, chacun avec sa propre capacité, et une simulation pour toute écriture", () => {
    const tools = names.map((n) => registry.get(n));
    expect(tools.every(Boolean)).toBe(true);
    const capabilities = tools.map((t) => t!.capability);
    expect(new Set(capabilities).size).toBe(names.length);
    for (const tool of tools) {
      if (tool!.effect === "write") expect(tool!.dryRun).toBeTypeOf("function");
    }
    expect(registry.get("run_workflow")!.minLevel).toBe(2);
    expect(registry.get("mcp_act")!.minLevel).toBe(2);
  });

  const policy = (name: string, input: unknown, constraints?: Record<string, unknown>) =>
    evaluateToolPolicy(registry.get(name)!, input, constraints, 0);

  it("run_workflow est fermé par défaut et limité à la liste des workflows autorisés", () => {
    expect(policy("run_workflow", { workflow: "a" }).allowed).toBe(false);
    expect(policy("run_workflow", { workflow: "a" }, { workflows: ["b"] }).allowed).toBe(false);
    expect(policy("run_workflow", { workflow: "a" }, { workflows: ["a", "b"] }).allowed).toBe(true);
  });

  it("les outils MCP exigent un serveur autorisé, découverte comprise", () => {
    for (const tool of ["mcp_list_tools", "mcp_read", "mcp_act"]) {
      expect(policy(tool, { server: "docs" }).allowed).toBe(false);
      expect(policy(tool, { server: "docs" }, { mcpServers: ["autre"] }).allowed).toBe(false);
      expect(policy(tool, { server: "docs" }, { mcpServers: ["docs"] }).allowed).toBe(true);
    }
  });

  it("zoho : modules restreignables par agent, contraintes inconnues bloquantes", () => {
    expect(policy("zoho_search", { module: "Deals" }, { zohoModules: ["Leads"] }).allowed).toBe(
      false,
    );
    expect(policy("zoho_search", { module: "Leads" }, { zohoModules: ["Leads"] }).allowed).toBe(
      true,
    );
    expect(policy("zoho_search", { module: "Leads" }).allowed).toBe(true);
    expect(policy("zoho_search", { module: "Leads" }, { inconnue: 1 }).allowed).toBe(false);
  });

  it("run_workflow : la simulation signale un workflow inconnu ou des champs manquants", async () => {
    const tool = registry.get("run_workflow")!;
    const services = {
      listWorkflows: async () => [
        {
          slug: "notifier",
          name: "Notifier",
          description: "x",
          inputFields: [{ name: "message", type: "string", required: true }],
        },
      ],
    };
    const ctx = { services, agentId: AGENT, missionId: null } as never;
    expect((await tool.dryRun!({ workflow: "zzz" }, ctx)).ok).toBe(false);
    const missing = await tool.dryRun!({ workflow: "notifier", input: {} }, ctx);
    expect(missing.ok).toBe(false);
    expect(missing.summary).toMatch(/message/);
    expect((await tool.dryRun!({ workflow: "notifier", input: { message: "a" } }, ctx)).ok).toBe(
      true,
    );
  });

  it("zoho_create_record : la simulation exige Last_Name (ou Subject pour les tâches)", async () => {
    const tool = registry.get("zoho_create_record")!;
    const ctx = { services: { zohoCreate: async () => ({ id: "1" }) }, agentId: AGENT } as never;
    expect((await tool.dryRun!({ module: "Leads", record: { Company: "X" } }, ctx)).ok).toBe(false);
    expect((await tool.dryRun!({ module: "Leads", record: { Last_Name: "X" } }, ctx)).ok).toBe(
      true,
    );
    expect((await tool.dryRun!({ module: "Tasks", record: { Subject: "S" } }, ctx)).ok).toBe(true);
  });
});

const baseStore = (over: Partial<ConnectorJobStore> = {}): ConnectorJobStore => ({
  begin: vi.fn(),
  finish: vi.fn(async () => ({ applied: true, status: "ok" })),
  catalog: vi.fn(async () => []),
  start: vi.fn(async () => ({ runId: RUN })),
  getRun: vi.fn(),
  resolveMcp: vi.fn(),
  recordMcpCheck: vi.fn(),
  ...over,
});

describe("services d'intégration des agents", () => {
  it("n8n non configuré : le lancement est refusé sans toucher la base", async () => {
    const store = baseStore();
    const services = createIntegrationToolServices({ store, config: {} });
    await expect(
      services.startWorkflow!({ agentId: AGENT, missionId: null, slug: "a", input: {} }),
    ).rejects.toThrow(/n'est pas configuré/);
    expect(store.start).not.toHaveBeenCalled();
  });

  it("un agent ne relit que ses propres exécutions", async () => {
    const run = (agentId: string | null) => ({
      status: "succeeded",
      output: { a: 1 },
      error: null,
      awaitingCallback: false,
      agent: agentId ? { id: agentId, name: "x" } : null,
    });
    const own = createIntegrationToolServices({
      store: baseStore({ getRun: vi.fn(async () => run(AGENT) as never) }),
      config: {},
    });
    expect((await own.getWorkflowRun!({ agentId: AGENT, runId: RUN }))?.output).toEqual({ a: 1 });
    const other = createIntegrationToolServices({
      store: baseStore({
        getRun: vi.fn(async () => run("33333333-3333-4333-8333-333333333333") as never),
      }),
      config: {},
    });
    expect(await other.getWorkflowRun!({ agentId: AGENT, runId: RUN })).toBeNull();
  });

  describe("MCP : liste blanche, lecture ou action, jeton du coffre", () => {
    const server = {
      id: "s1",
      slug: "docs",
      name: "Docs",
      url: "https://mcp.exemple.fr/api",
      secretName: "docs_token",
      allowedTools: ["rechercher", "creer_fiche"],
      readTools: ["rechercher"],
      tools: [{ name: "rechercher", description: "Cherche." }],
    };
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const message = JSON.parse(String(init!.body)) as {
        id?: number;
        method: string;
        params: { name: string };
      };
      if (message.method === "notifications/initialized")
        return new Response(null, { status: 202 });
      const result =
        message.method === "initialize"
          ? { protocolVersion: "2025-06-18" }
          : { content: [{ type: "text", text: `fait:${message.params?.name}` }] };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }), {
        headers: { "content-type": "application/json" },
      });
    });
    const make = (vault: IntegrationConfig["readVaultSecret"]) =>
      createIntegrationToolServices({
        store: baseStore({ resolveMcp: vi.fn(async () => server as never) }),
        config: {
          readVaultSecret: vault,
          mcpOptions: { allowPrivateNetwork: true, fetchImpl: fetchImpl as never },
        },
      });

    it("sépare lecture et action et refuse tout outil hors liste", async () => {
      const services = make(async () => "jeton");
      const listed = await services.mcpListTools!({ server: "docs" });
      expect(listed.tools).toEqual([
        { name: "creer_fiche", description: "", kind: "action" },
        { name: "rechercher", description: "Cherche.", kind: "read" },
      ]);
      await expect(
        services.mcpCall!({ server: "docs", tool: "supprimer", args: {}, kind: "action" }),
      ).rejects.toThrow(/pas autorisé/);
      await expect(
        services.mcpCall!({ server: "docs", tool: "creer_fiche", args: {}, kind: "read" }),
      ).rejects.toThrow(/mcp_act/);
      await expect(
        services.mcpCall!({ server: "docs", tool: "rechercher", args: {}, kind: "action" }),
      ).rejects.toThrow(/mcp_read/);
    });

    it("appelle l'outil avec le jeton du coffre, et échoue clairement si le secret manque", async () => {
      const ok = await make(async (integration, name) =>
        integration === "mcp" && name === "docs_token" ? "jeton-du-coffre" : null,
      ).mcpCall!({ server: "docs", tool: "rechercher", args: { q: "x" }, kind: "read" });
      expect(ok).toEqual({ text: "fait:rechercher", isError: false });
      const auths = fetchImpl.mock.calls.map(
        (c) => (c[1]!.headers as Record<string, string>).Authorization,
      );
      expect(auths.every((a) => a === "Bearer jeton-du-coffre")).toBe(true);
      await expect(
        make(async () => null).mcpCall!({
          server: "docs",
          tool: "rechercher",
          args: {},
          kind: "read",
        }),
      ).rejects.toThrow(/introuvable dans le coffre/);
    });
  });
});

describe("exécution d'un workflow par le moteur", () => {
  const trace = { info: vi.fn(async () => undefined), warn: vi.fn(), error: vi.fn() } as never;
  const begin = (attempts = 1) => ({
    skip: false,
    slug: "notifier",
    webhookPath: "primeo/notifier",
    input: { message: "a" },
    timeoutSeconds: 30,
    attempts,
  });
  const config = (fetchImpl: typeof fetch, apiPublicUrl?: string): IntegrationConfig => ({
    n8n: {
      baseUrl: "https://n8n.exemple.fr",
      signingSecret: "s".repeat(40),
      fetchImpl,
      apiPublicUrl,
    },
  });
  const reply = (body: unknown, status = 200) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

  it("réponse immédiate : enregistre le résultat", async () => {
    const store = baseStore({ begin: vi.fn(async () => begin()) });
    const execute = createWorkflowExecutor({
      store,
      config: config(reply({ status: "succeeded", output: { n: 1 } })),
    });
    expect(await execute(RUN, trace)).toEqual({ status: "succeeded" });
    expect(store.finish).toHaveBeenCalledWith(RUN, "succeeded", { n: 1 }, null);
  });

  it("accusé de réception : attend le rappel, avec l'adresse de rappel transmise à n8n", async () => {
    const store = baseStore({ begin: vi.fn(async () => begin()) });
    const fetchImpl = vi.fn(reply({ message: "started" }));
    const execute = createWorkflowExecutor({
      store,
      config: config(fetchImpl as never, "https://api.exemple.fr/"),
    });
    expect(await execute(RUN, trace)).toEqual({ status: "running", waiting: true });
    expect(store.finish).toHaveBeenCalledWith(RUN, "waiting", null, null);
    const sent = JSON.parse(
      String(((fetchImpl.mock.calls[0] as unknown[])[1] as { body?: unknown } | undefined)?.body),
    );
    expect(sent.callbackUrl).toBe(`https://api.exemple.fr/integrations/n8n/callback/${RUN}`);
  });

  it("accusé de réception sans adresse publique : échec explicite plutôt qu'une attente sans fin", async () => {
    const store = baseStore({ begin: vi.fn(async () => begin()) });
    const execute = createWorkflowExecutor({ store, config: config(reply({ message: "ok" })) });
    expect(await execute(RUN, trace)).toEqual({ status: "failed" });
    expect(store.finish).toHaveBeenCalledWith(
      RUN,
      "failed",
      null,
      expect.stringMatching(/API_PUBLIC_URL/),
    );
  });

  it("erreur temporaire : relance tant qu'il reste des tentatives, puis marque l'échec", async () => {
    const down = reply({}, 503);
    const retry = baseStore({ begin: vi.fn(async () => begin(1)) });
    await expect(
      createWorkflowExecutor({ store: retry, config: config(down) })(RUN, trace),
    ).rejects.toMatchObject({ retryable: true });
    expect(retry.finish).not.toHaveBeenCalled();
    const last = baseStore({ begin: vi.fn(async () => begin(3)) });
    await expect(
      createWorkflowExecutor({ store: last, config: config(down) })(RUN, trace),
    ).rejects.toMatchObject({ retryable: false });
    expect(last.finish).toHaveBeenCalledWith(RUN, "failed", null, expect.stringContaining("503"));
  });

  it("erreur définitive (webhook introuvable) : échec immédiat, sans nouvelle tentative", async () => {
    const store = baseStore({ begin: vi.fn(async () => begin(1)) });
    await expect(
      createWorkflowExecutor({ store, config: config(reply({}, 404)) })(RUN, trace),
    ).rejects.toMatchObject({ retryable: false });
    expect(store.finish).toHaveBeenCalledWith(
      RUN,
      "failed",
      null,
      expect.stringMatching(/introuvable/),
    );
  });

  it("exécution déjà terminée ou annulée : rien n'est appelé", async () => {
    const store = baseStore({ begin: vi.fn(async () => ({ skip: true, status: "cancelled" })) });
    const fetchImpl = vi.fn(reply({}));
    const out = await createWorkflowExecutor({ store, config: config(fetchImpl as never) })(
      RUN,
      trace,
    );
    expect(out.status).toBe("cancelled");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("n8n absent de la configuration : échec clair", async () => {
    const store = baseStore({ begin: vi.fn(async () => begin()) });
    await expect(createWorkflowExecutor({ store, config: {} })(RUN, trace)).rejects.toThrow(
      /N8N_BASE_URL/,
    );
    expect(store.finish).toHaveBeenCalledWith(RUN, "failed", null, expect.any(String));
  });
});
