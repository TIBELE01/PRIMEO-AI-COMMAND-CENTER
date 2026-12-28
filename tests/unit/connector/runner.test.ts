import { describe, expect, it, vi } from "vitest";
import { freeLimitInfo, OpenCodeClient } from "../../../apps/connector/src/opencode-client";
import {
  assistantTextOf,
  outcomeForAssistant,
  promptMessageIdForUserMessage,
} from "../../../apps/connector/src/runner";
import type { OpenCodeAssistantMessage } from "../../../apps/connector/src/opencode-client";

const assistant = (
  overrides: Partial<OpenCodeAssistantMessage> = {},
): OpenCodeAssistantMessage => ({
  id: "msg_assistant",
  type: "assistant",
  content: [{ type: "text", text: "Bonjour" }],
  time: { created: 1_000 },
  ...overrides,
});

describe("connecteur — identifiants et lecture des réponses", () => {
  it("dérive un identifiant de prompt déterministe et valide", () => {
    const messageId = "11111111-2222-4333-8444-555555555555";
    const promptId = promptMessageIdForUserMessage(messageId);
    expect(promptId).toBe("msg_prl_11111111222243338444555555555555");
    expect(promptId).toMatch(/^msg_/);
  });

  it("concatène uniquement les parties texte de la réponse", () => {
    const text = assistantTextOf(
      assistant({
        content: [
          { type: "reasoning", text: "réflexion interne" },
          { type: "text", text: " Première partie " },
          { type: "tool", text: "outil" },
          { type: "text", text: "Seconde partie" },
        ],
      }),
    );
    expect(text).toBe("Première partie\nSeconde partie");
  });

  it("laisse la réponse en streaming tant que la session est active", () => {
    const outcome = outcomeForAssistant(assistant({ finish: "stop" }), {
      isActive: true,
      hasPendingPermission: false,
      inactiveStreak: 0,
    });
    expect(outcome).toMatchObject({ id: "msg_assistant", status: "streaming", terminal: false });
  });

  it("clôt la réponse en « done » ou « error » quand la session est inactive", () => {
    const done = outcomeForAssistant(assistant({ finish: "stop" }), {
      isActive: false,
      hasPendingPermission: false,
      inactiveStreak: 1,
    });
    expect(done).toMatchObject({ status: "done", terminal: true });

    const failed = outcomeForAssistant(
      assistant({
        content: [],
        finish: "error",
        error: { type: "provider.free-limit", message: "Quota atteint", status: 429 },
      }),
      { isActive: false, hasPendingPermission: false, inactiveStreak: 0 },
    );
    expect(failed.status).toBe("error");
    expect(failed.terminal).toBe(true);
    expect(failed.text).toContain("Quota atteint");
    expect(failed.metadata).toMatchObject({
      finish: "error",
      error: { type: "provider.free-limit", message: "Quota atteint", status: 429 },
    });
  });

  it("extrait la cause et retryAfterMs d'un quota gratuit HTTP 429", () => {
    const info = freeLimitInfo({
      status: 429,
      error: {
        type: "provider.free-limit",
        message: "Free usage limit reached",
        status: 429,
        retryAfterMs: 3_914_000,
      },
    });
    expect(info).toMatchObject({ retryAfterMs: 3_914_000 });
    expect(freeLimitInfo(new Error("erreur réseau"))).toBeNull();
  });

  it("ne clôt pas une réponse en attente d'une permission du fondateur", () => {
    const outcome = outcomeForAssistant(assistant({ finish: "stop" }), {
      isActive: false,
      hasPendingPermission: true,
      inactiveStreak: 10,
    });
    expect(outcome).toMatchObject({ status: "streaming", terminal: false });
  });

  it("clôt après plusieurs cycles inactifs même sans finish explicite", () => {
    const outcome = outcomeForAssistant(assistant({ finish: undefined }), {
      isActive: false,
      hasPendingPermission: false,
      inactiveStreak: 3,
    });
    expect(outcome).toMatchObject({ status: "done", terminal: true });
  });
});

describe("client OpenCode — garde-fous", () => {
  it("refuse la réponse de permission « always » sans appel réseau", async () => {
    const fetchImpl = vi.fn();
    const client = new OpenCodeClient({
      baseUrl: "http://127.0.0.1:49374",
      password: "test",
      teamDir: "/tmp/team",
      fetchImpl: fetchImpl as never,
    });
    await expect(
      client.replyPermission({
        sessionId: "ses_1",
        requestId: "per_1",
        decision: "always" as never,
      }),
    ).rejects.toThrow(/once.*reject|autorisées/);
    expect(fetchImpl).not.toHaveBeenCalled();

    const ok = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const clientOk = new OpenCodeClient({
      baseUrl: "http://127.0.0.1:49374",
      password: "test",
      teamDir: "/tmp/team",
      fetchImpl: ok as never,
    });
    await clientOk.replyPermission({
      sessionId: "ses_1",
      requestId: "per_1",
      decision: "once",
    });
    expect(ok).toHaveBeenCalledTimes(1);
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:49374/api/session/ses_1/permission/per_1/reply");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ decision: "once" });
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Basic /);
  });

  it("envoie le dossier de l'équipe en paramètre de localisation", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const client = new OpenCodeClient({
      baseUrl: "http://127.0.0.1:49374",
      password: "test",
      teamDir: "/data/primeo-ai-team",
      fetchImpl: fetchImpl as never,
    });
    expect(await client.listPermissions()).toEqual([]);
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/api/permission/request");
    expect(parsed.searchParams.get("location[directory]")).toBe("/data/primeo-ai-team");
  });

  it("lit les messages du plus récent au plus ancien puis rétablit l'ordre chronologique", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ data: [{ id: "m3", type: "idle" }, { id: "m1", type: "user" }] }),
          { status: 200 },
        ),
    );
    const client = new OpenCodeClient({
      baseUrl: "http://127.0.0.1:49374",
      password: "test",
      teamDir: "/data/primeo-ai-team",
      fetchImpl: fetchImpl as never,
    });
    expect((await client.getMessages("ses_1", 120)).map((m) => m.id)).toEqual(["m1", "m3"]);
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    const parsed = new URL(url);
    expect(parsed.searchParams.get("order")).toBe("desc");
    expect(parsed.searchParams.get("limit")).toBe("120");
  });

  it("annule une form orpheline et transmet un modèle de repli gratuit", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ method: String(init?.method), url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response("{}", { status: 200 });
    });
    const client = new OpenCodeClient({
      baseUrl: "http://127.0.0.1:49374",
      password: "test",
      teamDir: "/data/primeo-ai-team",
      fetchImpl: fetchImpl as never,
    });
    await client.cancelForm("ses_1", "frm_1", "question orpheline annulée");
    await client.sendPrompt("ses_1", {
      id: "msg_1",
      text: "Reprends",
      model: { providerID: "opencode", modelID: "big-pickle" },
    });
    expect(calls[0]?.method).toBe("DELETE");
    expect(calls[0]?.url).toContain("/api/session/ses_1/form/frm_1");
    expect(calls[1]?.body).toMatchObject({
      model: { providerID: "opencode", modelID: "big-pickle" },
    });
  });
});
