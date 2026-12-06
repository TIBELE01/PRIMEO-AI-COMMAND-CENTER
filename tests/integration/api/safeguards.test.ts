import type { AccessStore, SafeguardsStore, SecretVault } from "@primeo/integrations/supabase";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import {
  isSensitiveRoute,
  SlidingWindowLimiter,
} from "../../../apps/api/src/middleware/abuse-protection";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-2222-4333-8444-555555555555";
const calls: Array<[string, unknown[]]> = [];
const rec =
  <R>(name: string, result: R) =>
  async (...args: unknown[]): Promise<R> => {
    calls.push([name, args]);
    return result;
  };

const store = {
  killSwitchStatus: rec("status", { systemHalted: false, active: [], history: [], blocked: [] }),
  activateKillSwitch: rec("activate", { id: ID, requeuedJobs: 2 }),
  releaseKillSwitch: rec("release", undefined),
  quotaOverview: rec("quotas", {
    defaults: { callsPerHour: 200, toolCallsPerHour: 300, activeMissions: 8, dailyBudgetUsd: 10 },
    agents: [],
    violations: [],
  }),
  saveQuota: rec("saveQuota", undefined),
  outputRules: rec("rules", [
    { rule: "forbidden_terms", mode: "block", params: { terms: ["garanti"] } },
  ]),
  saveOutputRule: rec("saveRule", undefined),
  listOutputValidations: rec("validations", { total: 0, blocked24h: 0, flagged24h: 0, items: [] }),
} as unknown as SafeguardsStore;

const vault = {
  list: rec("secretList", { enabled: true, currentKeyVersion: 1, integrations: [], items: [] }),
  put: rec("secretPut", undefined),
  remove: rec("secretRemove", true),
  rotate: rec("secretRotate", { rotated: 0, keyVersion: 1 }),
} as unknown as SecretVault;

const EXECUTIVE_PERMS = [
  "killswitch.read",
  "killswitch.trigger",
  "quotas.read",
  "quotas.manage",
  "outputs.read",
  "outputs.configure",
  "secrets.manage",
];
const access = (executive: boolean): AccessStore =>
  ({
    myPermissions: async () => (executive ? EXECUTIVE_PERMS : ["agents.read"]),
  }) as unknown as AccessStore;

describe("API garde-fous (P66–P69)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;

  beforeAll(async () => {
    auth = await createTestAuth();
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
        createSafeguardsStore: () => store,
        secretVault: () => vault,
        abuseLimits: {
          generalPerMinute: 100000,
          sensitivePerMinute: 100000,
          userSensitivePerMinute: 100000,
          authFailuresPer5Min: 100000,
        },
      } as never,
    );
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

  const ROUTES: [string, string, unknown?][] = [
    ["GET", "/kill-switch"],
    ["POST", "/kill-switch", { scope: "system", reason: "test" }],
    ["POST", `/kill-switch/${ID}/release`, { reason: "fin" }],
    ["GET", "/quotas"],
    ["PUT", "/quotas/defaults", { callsPerHour: 100 }],
    ["PUT", `/quotas/agents/${ID}`, { activeMissions: 2 }],
    ["GET", "/output-rules"],
    ["PUT", "/output-rules/secret_leak", { mode: "block" }],
    ["POST", "/output-rules/check", { text: "bonjour" }],
    ["GET", "/output-validations"],
    ["GET", "/secrets"],
    ["PUT", "/secrets/anthropic/api_key", { value: "x" }],
    ["DELETE", "/secrets/anthropic/api_key"],
    ["POST", "/secrets/rotate"],
  ];

  it.each(ROUTES)("%s %s : refusé sans jeton (401)", async (method, url, body) => {
    expect((await send(method as "GET", url, body, EXECUTIVE_ID, true)).statusCode).toBe(401);
  });

  it.each(ROUTES)("%s %s : refusé sans le droit côté serveur (403)", async (method, url, body) => {
    expect((await send(method as "GET", url, body, OBSERVER_ID)).statusCode).toBe(403);
  });

  it("n'appelle jamais le magasin quand le droit manque", () => {
    expect(calls).toHaveLength(0);
  });

  it("arrêt d'urgence : activation, lecture, levée", async () => {
    expect((await send("GET", "/kill-switch")).json()).toMatchObject({ systemHalted: false });
    const created = await send("POST", "/kill-switch", {
      scope: "agent",
      targetId: ID,
      reason: "Dérive",
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ id: ID, requeuedJobs: 2 });
    expect(
      (await send("POST", `/kill-switch/${ID}/release`, { reason: "Corrigé" })).json(),
    ).toEqual({ ok: true });
    expect(calls.map(([name]) => name)).toEqual(
      expect.arrayContaining(["status", "activate", "release"]),
    );
  });

  it("refuse un arrêt sans cible, ou système avec cible, ou sans motif", async () => {
    expect(
      (await send("POST", "/kill-switch", { scope: "agent", reason: "Dérive" })).statusCode,
    ).toBe(400);
    expect(
      (await send("POST", "/kill-switch", { scope: "system", targetId: ID, reason: "Dérive" }))
        .statusCode,
    ).toBe(400);
    expect((await send("POST", "/kill-switch", { scope: "system", reason: "x" })).statusCode).toBe(
      400,
    );
  });

  it("quotas : lecture et écriture validées", async () => {
    expect((await send("GET", "/quotas")).json()).toMatchObject({
      defaults: { callsPerHour: 200 },
    });
    expect((await send("PUT", "/quotas/defaults", { callsPerHour: 0 })).statusCode).toBe(400);
    expect((await send("PUT", "/quotas/defaults", { callsPerHour: null })).statusCode).toBe(200);
  });

  it("règles de sortie : liste fusionnée et essai d'un texte", async () => {
    const rules = (await send("GET", "/output-rules")).json() as {
      rules: Array<{ rule: string; mode: string }>;
    };
    expect(rules.rules).toHaveLength(9);
    expect(rules.rules.find((r) => r.rule === "forbidden_terms")?.mode).toBe("block");
    const check = (
      await send("POST", "/output-rules/check", { text: "Rendement garanti" })
    ).json() as {
      verdict: string;
    };
    expect(check.verdict).toBe("block");
    const secret = (
      await send("POST", "/output-rules/check", { text: "clé sk-ant-abcdefghijklmnop1234" })
    ).json() as {
      verdict: string;
    };
    expect(secret.verdict).toBe("block");
    expect((await send("PUT", "/output-rules/inconnue", { mode: "block" })).statusCode).toBe(400);
  });

  it("secrets : écriture seule, jamais de valeur renvoyée", async () => {
    const put = await send("PUT", "/secrets/anthropic/api_key", { value: "valeur-tres-secrete" });
    expect(put.json()).toEqual({ ok: true });
    expect(put.body).not.toContain("valeur-tres-secrete");
    expect((await send("PUT", "/secrets/Anthropic/API KEY", { value: "x" })).statusCode).toBe(400);
  });

  it("anti-abus : les actions sensibles sont limitées (429 + Retry-After), puis l'adresse est bloquée", async () => {
    const strict = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createAccessStore: () => access(true),
        createSafeguardsStore: () => store,
        secretVault: () => vault,
        abuseLimits: { sensitivePerMinute: 5, violationsBeforeBlock: 3 },
      } as never,
    );
    await strict.ready();
    const post = async (ip: string) =>
      strict.inject({
        method: "POST",
        url: "/kill-switch",
        remoteAddress: ip,
        headers: { authorization: `Bearer ${await auth.token()}` },
        payload: { scope: "system", reason: "essai" },
      });
    const codes: number[] = [];
    let retryAfter: string | undefined;
    for (let i = 0; i < 12; i += 1) {
      const res = await post("10.9.9.9");
      codes.push(res.statusCode);
      if (res.statusCode === 429) retryAfter = res.headers["retry-after"] as string;
    }
    expect(codes.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(codes.slice(5).every((c) => c === 429)).toBe(true);
    expect(Number(retryAfter)).toBeGreaterThan(0);
    // Une autre adresse n'est pas touchée.
    expect((await post("10.8.8.8")).statusCode).toBe(201);
    // L'adresse bloquée l'est aussi pour les lectures.
    const read = await strict.inject({
      method: "GET",
      url: "/quotas",
      remoteAddress: "10.9.9.9",
      headers: { authorization: `Bearer ${await auth.token()}` },
    });
    expect(read.statusCode).toBe(429);
    await strict.close();
  });
});

describe("limiteur", () => {
  it("fenêtre glissante : refuse au-delà de la limite puis libère", () => {
    const limiter = new SlidingWindowLimiter();
    expect(limiter.hit("k", 2, 1000, 0).allowed).toBe(true);
    expect(limiter.hit("k", 2, 1000, 100).allowed).toBe(true);
    const refused = limiter.hit("k", 2, 1000, 200);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBe(800);
    expect(limiter.hit("k", 2, 1000, 1001).allowed).toBe(true);
  });

  it("classe les routes sensibles", () => {
    expect(isSensitiveRoute("POST", "/kill-switch")).toBe(true);
    expect(isSensitiveRoute("PUT", "/secrets/a/b")).toBe(true);
    expect(isSensitiveRoute("POST", "/approvals/x/decision")).toBe(true);
    expect(isSensitiveRoute("GET", "/missions")).toBe(false);
    expect(isSensitiveRoute("GET", "/secrets")).toBe(true);
  });
});
