import type { AccessStore, ConnectorIdentity, OpenCodeStore } from "@primeo/integrations/supabase";
import type {
  OpenCodeAgent,
  OpenCodeMessage,
  OpenCodeOverview,
  OpenCodeThread,
  OpenCodeThreadDetail,
  TeamRequest,
} from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const NOW = "2027-01-01T00:00:00.000Z";
const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const THREAD_ID = "22222222-2222-4222-8222-222222222222";
const PERMISSION_ID = "33333333-3333-4333-8333-333333333333";
const CONNECTOR_ID = "44444444-4444-4444-8444-444444444444";
const DECISION_ID = "55555555-5555-4555-8555-555555555555";
const CONNECTOR_TOKEN = "prl_jeton_de_test_0123456789abcdef";

const agent: OpenCodeAgent = {
  id: AGENT_ID,
  opencodeId: "dg-ia",
  name: "dg-ia",
  displayName: "DG IA",
  description: "Directeur général IA — orchestrateur de l'équipe.",
  role: "dg",
  direction: null,
  mode: "primary",
  modelProvider: "opencode",
  modelName: "modele-test",
  color: "#0055FF",
  sortOrder: 0,
  isPrimary: true,
  metadata: {},
  syncedAt: NOW,
};

const overview: OpenCodeOverview = {
  generatedAt: NOW,
  connector: {
    id: CONNECTOR_ID,
    name: "termux",
    version: "1.0.0",
    lastSeenAt: NOW,
    online: true,
    metadata: {},
  },
  counts: {
    agents: 24,
    directions: 7,
    operational: 16,
    activeThreads: 0,
    queuedCommands: 0,
    pendingPermissions: 0,
    pendingRequests: 0,
    missionsActive: 0,
    reports: 0,
    syntheses: 0,
    journalLines: 0,
    decisions: 0,
  },
  snapshot: {
    generatedAt: NOW,
    missions: [],
    reports: { count: 0, recent: [] },
    syntheses: { count: 0, items: [] },
    journal: { lines: 0, lastEntryAt: null },
    automations: [],
    mcp: [],
    decisions: { count: 0, latest: null },
  },
};

const thread: OpenCodeThread = {
  id: THREAD_ID,
  agentId: AGENT_ID,
  agentOpenCodeId: "dg-ia",
  agentDisplayName: "DG IA",
  agentRole: "dg",
  agentDirection: null,
  title: "DG IA",
  opencodeSessionId: null,
  directory: null,
  createdAt: NOW,
  updatedAt: NOW,
  lastMessageAt: null,
};

const message: OpenCodeMessage = {
  id: "66666666-6666-4666-8666-666666666666",
  threadId: THREAD_ID,
  role: "user",
  content: "Bonjour DG IA",
  status: "queued",
  opencodeMessageId: null,
  metadata: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const detail: OpenCodeThreadDetail = { thread, messages: [], pendingPermissions: [] };

const request: TeamRequest = {
  id: "V-2026-001",
  title: "Valider la dépense fictive",
  description: "Demande de test",
  category: "N1",
  priority: "normale",
  status: "pending",
  sourceFile: "workspace/99-validations/demandes/V-2026-001.md",
  metadata: {},
  createdAt: NOW,
  updatedAt: NOW,
  latestDecision: null,
};

const identity: ConnectorIdentity = { id: CONNECTOR_ID, name: "termux" };

function createStore() {
  const decidePermission = vi.fn(async () => undefined);
  const decideRequest = vi.fn(async () => ({ decisionId: DECISION_ID }));
  const sendMessage = vi.fn(async () => ({ thread, message }));
  const authenticateConnector = vi.fn(async (token: string) =>
    token === CONNECTOR_TOKEN ? identity : null,
  );
  const heartbeat = vi.fn(async () => ({ name: "termux" }));
  const claimCommands = vi.fn(async () => []);
  const completeCommand = vi.fn(async () => undefined);
  const createConnector = vi.fn(async (name: string) => ({
    id: CONNECTOR_ID,
    name,
    token: CONNECTOR_TOKEN,
  }));
  const store = {
    overview: vi.fn(async () => overview),
    listAgents: vi.fn(async () => [agent]),
    listThreads: vi.fn(async () => [thread]),
    ensureThread: vi.fn(async () => thread),
    threadDetail: vi.fn(async () => detail),
    sendMessage,
    interruptThread: vi.fn(async () => undefined),
    listPermissions: vi.fn(async () => []),
    decidePermission,
    listRequests: vi.fn(async () => [request]),
    decideRequest,
    enqueueSync: vi.fn(async () => undefined),
    createConnector,
    authenticateConnector,
    heartbeat,
    claimCommands,
    completeCommand,
    syncAgents: vi.fn(async () => 24),
    syncRequests: vi.fn(async () => 1),
    syncPermissions: vi.fn(async () => 0),
    syncMessages: vi.fn(async () => []),
    listBoundThreads: vi.fn(async () => []),
  } as unknown as OpenCodeStore;
  return {
    store,
    spies: {
      decidePermission,
      decideRequest,
      sendMessage,
      authenticateConnector,
      heartbeat,
      claimCommands,
      completeCommand,
      createConnector,
    },
  };
}

const PERMISSIONS = ["opencode.read", "opencode.manage"];
const access = (executive: boolean): AccessStore =>
  ({
    myPermissions: async () => (executive ? PERMISSIONS : ["agents.read"]),
  }) as unknown as AccessStore;

describe("API Équipe IA et Primeo Link", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  let spies: ReturnType<typeof createStore>["spies"];
  let executiveToken: string;

  beforeAll(async () => {
    auth = await createTestAuth();
    executiveToken = await auth.token(EXECUTIVE_ID);
    const built = createStore();
    spies = built.spies;
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createAccessStore: (token: string) => access(decodeJwt(token).sub === EXECUTIVE_ID),
        opencodeStore: built.store,
        abuseLimits: {
          generalPerMinute: 1e9,
          sensitivePerMinute: 1e9,
          userSensitivePerMinute: 1e9,
          authFailuresPer5Min: 1e9,
        },
      } as never,
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const asExecutive = async (path: string, init?: { method?: string; payload?: unknown }) => {
    const response = await app.inject({
      method: (init?.method ?? "GET") as "GET",
      url: path,
      headers: { authorization: `Bearer ${executiveToken}` },
      ...(init?.payload !== undefined ? { payload: init.payload } : {}),
    });
    return response;
  };

  it("sert la vue d'ensemble au fondateur et la refuse à l'observateur", async () => {
    const allowed = await asExecutive("/opencode/overview");
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toMatchObject({ counts: { agents: 24 } });

    const observerToken = await auth.token(OBSERVER_ID);
    const denied = await app.inject({
      method: "GET",
      url: "/opencode/overview",
      headers: { authorization: `Bearer ${observerToken}` },
    });
    expect(denied.statusCode).toBe(403);
  });

  it("refuse toute réponse de permission autre que « once » ou « reject »", async () => {
    for (const decision of ["always", "allow", "once_all"]) {
      const response = await asExecutive(`/opencode/permissions/${PERMISSION_ID}/decision`, {
        method: "POST",
        payload: { decision },
      });
      expect(response.statusCode, decision).toBe(400);
    }
    expect(spies.decidePermission).not.toHaveBeenCalled();

    const accepted = await asExecutive(`/opencode/permissions/${PERMISSION_ID}/decision`, {
      method: "POST",
      payload: { decision: "once" },
    });
    expect(accepted.statusCode).toBe(200);
    expect(spies.decidePermission).toHaveBeenCalledWith(PERMISSION_ID, "once", undefined);
  });

  it("enregistre la décision du fondateur sur une demande de validation", async () => {
    const response = await asExecutive("/opencode/requests/V-2026-001/decision", {
      method: "POST",
      payload: { decision: "approved", comment: "Validé pour test" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, decisionId: DECISION_ID });
    expect(spies.decideRequest).toHaveBeenCalledWith(
      "V-2026-001",
      "approved",
      "Validé pour test",
      EXECUTIVE_ID,
    );

    const invalid = await asExecutive("/opencode/requests/V-2026-001/decision", {
      method: "POST",
      payload: { decision: "maybe" },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("ouvre un fil et met le message du fondateur en file", async () => {
    const opened = await asExecutive("/opencode/threads", {
      method: "POST",
      payload: { agentId: AGENT_ID },
    });
    expect(opened.statusCode).toBe(200);
    expect(opened.json()).toMatchObject({ thread: { id: THREAD_ID } });

    const sent = await asExecutive(`/opencode/threads/${THREAD_ID}/messages`, {
      method: "POST",
      payload: { content: "Bonjour DG IA" },
    });
    expect(sent.statusCode).toBe(200);
    expect(spies.sendMessage).toHaveBeenCalledWith(THREAD_ID, "Bonjour DG IA");

    const empty = await asExecutive(`/opencode/threads/${THREAD_ID}/messages`, {
      method: "POST",
      payload: { content: "   " },
    });
    expect(empty.statusCode).toBe(400);
  });

  it("génère un jeton connecteur et n'accepte que ce jeton sur les routes Primeo Link", async () => {
    const created = await asExecutive("/opencode/connectors", {
      method: "POST",
      payload: { name: "termux" },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({
      id: CONNECTOR_ID,
      name: "termux",
      token: CONNECTOR_TOKEN,
    });

    const anonymous = await app.inject({
      method: "POST",
      url: "/connector/heartbeat",
      payload: { version: "1.0.0" },
    });
    expect(anonymous.statusCode).toBe(401);

    // Le jeton du fondateur n'ouvre pas les routes connecteur.
    const withFounderToken = await app.inject({
      method: "POST",
      url: "/connector/heartbeat",
      headers: { authorization: `Bearer ${executiveToken}` },
      payload: { version: "1.0.0" },
    });
    expect(withFounderToken.statusCode).toBe(401);

    const heartbeat = await app.inject({
      method: "POST",
      url: "/connector/heartbeat",
      headers: { authorization: `Bearer ${CONNECTOR_TOKEN}` },
      payload: { version: "1.0.0" },
    });
    expect(heartbeat.statusCode).toBe(200);
    expect(heartbeat.json()).toMatchObject({
      connectorId: CONNECTOR_ID,
      name: "termux",
      heartbeatSeconds: 20,
      pollSeconds: 3,
      syncSeconds: 45,
    });
    expect(spies.heartbeat).toHaveBeenCalledWith(CONNECTOR_ID, {
      version: "1.0.0",
      metadata: undefined,
    });

    const claim = await app.inject({
      method: "POST",
      url: "/connector/commands/claim",
      headers: { authorization: `Bearer ${CONNECTOR_TOKEN}` },
      payload: { limit: 3 },
    });
    expect(claim.statusCode).toBe(200);
    expect(claim.json()).toEqual({ commands: [] });
    expect(spies.claimCommands).toHaveBeenCalledWith(CONNECTOR_ID, 3);
  });
});
