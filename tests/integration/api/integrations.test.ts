import type { AccessStore, ConnectorStore } from "@primeo/integrations/supabase";
import { signPayload, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "@primeo/integrations/n8n";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-2222-4333-8444-555555555555";
const RUN = "99999999-2222-4333-8444-555555555555";
const SECRET = "x".repeat(40);
const NOW = "2027-01-01T00:00:00.000Z";

const calls: Array<[string, unknown[]]> = [];
const rec =
  <R>(name: string, result: R) =>
  async (...args: unknown[]): Promise<R> => {
    calls.push([name, args]);
    return result;
  };

const workflow = {
  id: ID,
  slug: "notifier-equipe",
  name: "Notifier l'équipe",
  description: "Envoie un message à l'équipe.",
  webhookPath: "primeo/notifier-equipe",
  inputFields: [{ name: "message", type: "string", required: true }],
  timeoutSeconds: 60,
  isEnabled: true,
  createdAt: NOW,
};
const mcpServer = {
  id: ID,
  slug: "docs",
  name: "Documentation",
  url: "https://mcp.exemple.fr/api",
  hasSecret: false,
  secretName: null,
  allowedTools: ["rechercher"],
  readTools: ["rechercher"],
  isEnabled: true,
  tools: [],
  lastCheckAt: null,
  lastStatus: null,
  lastError: null,
  createdAt: NOW,
};
const run = {
  id: RUN,
  status: "queued",
  workflowId: ID,
  workflow: { slug: "notifier-equipe", name: "Notifier l'équipe" },
  agent: null,
  missionId: null,
  jobId: null,
  attempts: 0,
  awaitingCallback: false,
  error: null,
  startedAt: null,
  finishedAt: null,
  createdAt: NOW,
};

const store = {
  overview: rec("overview", {
    workflows: [workflow],
    runs: { running: 1, failed24h: 0, succeeded24h: 4 },
    mcpServers: [mcpServer],
  }),
  catalog: rec("catalog", { items: [workflow] }),
  saveWorkflow: rec("saveWorkflow", ID),
  deleteWorkflow: rec("deleteWorkflow", undefined),
  listRuns: rec("listRuns", { total: 1, items: [run] }),
  getRun: rec("getRun", run),
  startRun: rec("startRun", { runId: RUN }),
  cancelRun: rec("cancelRun", undefined),
  listMcpServers: rec("listMcpServers", { items: [mcpServer] }),
  saveMcpServer: rec("saveMcpServer", ID),
  deleteMcpServer: rec("deleteMcpServer", undefined),
} as unknown as ConnectorStore;

const finish = vi.fn(async (..._args: unknown[]) => ({ applied: true, status: "succeeded" }));
const mcpFetch = async (_url: unknown, init?: RequestInit) => {
  const message = JSON.parse(String(init!.body)) as { id?: number; method: string };
  if (message.method === "notifications/initialized") return new Response(null, { status: 202 });
  const result =
    message.method === "initialize"
      ? { protocolVersion: "2025-06-18" }
      : { tools: [{ name: "rechercher", description: "Cherche." }, { name: "autre" }] };
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }), {
    headers: { "content-type": "application/json" },
  });
};

const PERMS = ["integrations.read", "integrations.manage"];
const access = (executive: boolean): AccessStore =>
  ({ myPermissions: async () => (executive ? PERMS : ["agents.read"]) }) as unknown as AccessStore;

describe("API intégrations (P76–P77)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;

  const build = async (withN8n: boolean) =>
    buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createAccessStore: (token: string) => access(decodeJwt(token).sub === EXECUTIVE_ID),
        createConnectorStore: () => store,
        integrationConfig: {
          ...(withN8n
            ? {
                n8n: {
                  baseUrl: "https://n8n.exemple.fr",
                  signingSecret: SECRET,
                  apiPublicUrl: "https://api.exemple.fr",
                },
              }
            : {}),
          mcpOptions: { allowPrivateNetwork: true, fetchImpl: mcpFetch as never },
        },
        // Le magasin à clé de service est fourni par `serviceClient` ; ici on le remplace via l'environnement.
        abuseLimits: {
          generalPerMinute: 100000,
          sensitivePerMinute: 100000,
          userSensitivePerMinute: 100000,
          authFailuresPer5Min: 100000,
        },
      } as never,
    );

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await build(true);
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  const send = async (
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    payload?: unknown,
    userId = EXECUTIVE_ID,
    anonymous = false,
  ) =>
    app.inject({
      method,
      url,
      remoteAddress: userId === OBSERVER_ID ? "10.0.0.2" : "10.0.0.1",
      headers: anonymous ? {} : { authorization: `Bearer ${await auth.token(userId)}` },
      ...(payload === undefined ? {} : { payload: payload as never }),
    });

  const GUARDED: [string, string, unknown?][] = [
    ["GET", "/integrations/overview"],
    ["POST", "/integrations/n8n/test"],
    ["POST", "/integrations/zoho/test"],
    ["GET", "/integrations/workflows"],
    [
      "POST",
      "/integrations/workflows",
      {
        slug: "wf",
        name: "Workflow",
        description: "Un workflow de test.",
        webhookPath: "primeo/wf",
      },
    ],
    ["DELETE", `/integrations/workflows/${ID}`],
    ["POST", "/integrations/workflows/notifier-equipe/run", { input: {} }],
    ["GET", "/integrations/runs"],
    ["GET", `/integrations/runs/${RUN}`],
    ["POST", `/integrations/runs/${RUN}/cancel`],
    ["GET", "/integrations/mcp-servers"],
    ["DELETE", `/integrations/mcp-servers/${ID}`],
    ["POST", `/integrations/mcp-servers/${ID}/discover`],
  ];

  it.each(GUARDED)("%s %s : 401 sans jeton, 403 sans le droit", async (method, url, body) => {
    expect((await send(method as "GET", url, body, EXECUTIVE_ID, true)).statusCode).toBe(401);
    expect((await send(method as "GET", url, body, OBSERVER_ID)).statusCode).toBe(403);
  });

  it("l'aperçu fusionne l'état des connecteurs sans jamais exposer de secret", async () => {
    const res = await send("GET", "/integrations/overview");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.n8n).toMatchObject({ configured: true, baseUrlHost: "n8n.exemple.fr" });
    expect(body.zoho.configured).toBe(false);
    expect(body.workflows).toHaveLength(1);
    expect(body.runs.succeeded24h).toBe(4);
    expect(res.body).not.toContain(SECRET);
  });

  it("déclare, modifie et lance un workflow ; refuse un chemin de webhook dangereux", async () => {
    const valid = {
      slug: "notifier-equipe",
      name: "Notifier l'équipe",
      description: "Envoie un message à l'équipe.",
      webhookPath: "primeo/notifier-equipe",
      inputFields: [{ name: "message", type: "string", required: true }],
    };
    expect((await send("POST", "/integrations/workflows", valid)).statusCode).toBe(201);
    expect((await send("PUT", `/integrations/workflows/${ID}`, valid)).statusCode).toBe(200);
    expect(
      (await send("POST", "/integrations/workflows", { ...valid, webhookPath: "../admin" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await send("POST", "/integrations/workflows", { ...valid, slug: "Pas Valide" })).statusCode,
    ).toBe(400);
    const started = await send("POST", "/integrations/workflows/notifier-equipe/run", {
      input: { message: "Test" },
    });
    expect(started.statusCode).toBe(202);
    expect(started.json()).toEqual({ runId: RUN });
    expect(calls.some(([name]) => name === "startRun")).toBe(true);
  });

  it("refuse le lancement quand n8n n'est pas configuré", async () => {
    const bare = await build(false);
    await bare.ready();
    const res = await bare.inject({
      method: "POST",
      url: "/integrations/workflows/notifier-equipe/run",
      remoteAddress: "10.0.0.9",
      headers: { authorization: `Bearer ${await auth.token()}` },
      payload: { input: {} },
    });
    expect(res.statusCode).toBe(503);
    await bare.close();
  });

  it("MCP : HTTPS obligatoire pour déclarer un serveur", async () => {
    const server = {
      slug: "docs",
      name: "Documentation",
      url: "https://mcp.exemple.fr/api",
      allowedTools: ["rechercher"],
      readTools: ["rechercher"],
    };
    expect((await send("POST", "/integrations/mcp-servers", server)).statusCode).toBe(201);
    expect(
      (await send("POST", "/integrations/mcp-servers", { ...server, url: "http://mcp.exemple.fr" }))
        .statusCode,
    ).toBe(400);
  });

  describe("rappel signé de n8n (route publique)", () => {
    const url = `/integrations/n8n/callback/${RUN}`;
    const post = (body: string, headers: Record<string, string> = {}) =>
      app.inject({
        method: "POST",
        url,
        remoteAddress: "10.0.0.50",
        headers: { "content-type": "application/json", ...headers },
        payload: body,
      });
    const signed = (body: string, secret = SECRET, offset = 0) => {
      const ts = Math.floor(Date.now() / 1000) + offset;
      return {
        [TIMESTAMP_HEADER]: String(ts),
        [SIGNATURE_HEADER]: signPayload(secret, ts, body),
      };
    };

    it("sans clé de service, un rappel même signé reçoit 503 et rien n'est écrit", async () => {
      const body = JSON.stringify({ status: "succeeded", output: { ok: true } });
      const res = await post(body, signed(body));
      expect(res.statusCode).toBe(503);
      expect(finish).not.toHaveBeenCalled();
    });

    it("refuse l'absence de signature, une signature fausse et un horodatage périmé avant tout traitement", async () => {
      const body = JSON.stringify({ status: "succeeded" });
      expect((await post(body)).statusCode).toBe(401);
      expect((await post(body, signed(body, "y".repeat(40)))).statusCode).toBe(401);
      expect((await post(body, signed(body, SECRET, -4000))).statusCode).toBe(401);
      const tampered = signed(body);
      expect((await post(body.replace("succeeded", "failed"), tampered)).statusCode).toBe(401);
      expect(finish).not.toHaveBeenCalled();
    });
  });
});

describe("rappel signé de n8n avec clé de service", () => {
  it("applique le résultat d'un rappel valide, et rejette un corps invalide", async () => {
    const auth = await createTestAuth();
    const app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
        SUPABASE_SECRET_KEY: ["sb", "secret", "test_key_000000000000"].join("_"),
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createConnectorStore: () => store,
        integrationConfig: { n8n: { baseUrl: "https://n8n.exemple.fr", signingSecret: SECRET } },
        abuseLimits: { generalPerMinute: 100000 },
      } as never,
    );
    await app.ready();
    // Le client de service pointe vers un projet factice : on observe l'appel RPC qui part.
    const rpc = vi.fn();
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const target = String(input);
      if (target.startsWith(TEST_SUPABASE_URL) && target.includes("/rpc/workflow_run_finish")) {
        rpc(JSON.parse(String(init!.body)));
        return new Response(JSON.stringify({ applied: true, status: "succeeded" }), {
          headers: { "content-type": "application/json" },
        });
      }
      return original(input as never, init);
    }) as typeof fetch;
    try {
      const body = JSON.stringify({ status: "succeeded", output: { envoyes: 3 } });
      const ts = Math.floor(Date.now() / 1000);
      const ok = await app.inject({
        method: "POST",
        url: `/integrations/n8n/callback/${RUN}`,
        remoteAddress: "10.0.0.51",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: String(ts),
          [SIGNATURE_HEADER]: signPayload(SECRET, ts, body),
        },
        payload: body,
      });
      expect(ok.statusCode).toBe(200);
      expect(rpc).toHaveBeenCalledWith({
        p_id: RUN,
        p_status: "succeeded",
        p_output: { envoyes: 3 },
        p_error: null,
      });
      const bad = JSON.stringify({ status: "bizarre" });
      const res = await app.inject({
        method: "POST",
        url: `/integrations/n8n/callback/${RUN}`,
        remoteAddress: "10.0.0.51",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: String(ts),
          [SIGNATURE_HEADER]: signPayload(SECRET, ts, bad),
        },
        payload: bad,
      });
      expect(res.statusCode).toBe(400);
      expect(rpc).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = original;
      await app.close();
    }
  });
  it("découverte MCP : liste les outils, enregistre l'état de santé, signale les outils autorisés mais absents", async () => {
    const auth = await createTestAuth();
    const app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
        SUPABASE_SECRET_KEY: ["sb", "secret", "test_key_000000000000"].join("_"),
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createAccessStore: () => access(true),
        createConnectorStore: () => ({
          ...store,
          listMcpServers: async () => ({
            items: [{ ...mcpServer, allowedTools: ["rechercher", "disparu"] }],
          }),
        }),
        integrationConfig: {
          mcpOptions: { allowPrivateNetwork: true, fetchImpl: mcpFetch as never },
        },
        abuseLimits: {
          generalPerMinute: 100000,
          sensitivePerMinute: 100000,
          userSensitivePerMinute: 100000,
        },
      } as never,
    );
    await app.ready();
    const checks: unknown[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      const target = String(input);
      if (target.includes("/rpc/mcp_server_resolve")) {
        return new Response(
          JSON.stringify({
            ...mcpServer,
            allowedTools: ["rechercher", "disparu"],
            url: "https://mcp.exemple.fr/api",
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      if (target.includes("/rpc/mcp_server_record_check")) {
        checks.push(JSON.parse(String(init!.body)));
        return new Response("null", { headers: { "content-type": "application/json" } });
      }
      return original(input as never, init);
    }) as typeof fetch;
    try {
      const res = await app.inject({
        method: "POST",
        url: `/integrations/mcp-servers/${ID}/discover`,
        remoteAddress: "10.0.0.60",
        headers: { authorization: `Bearer ${await auth.token()}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(true);
      expect(body.message).toMatch(/2 outil\(s\)/);
      expect(body.message).toMatch(/absents du serveur : disparu/);
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({ p_id: ID, p_ok: true, p_error: null });
    } finally {
      globalThis.fetch = original;
      await app.close();
    }
  });
});
