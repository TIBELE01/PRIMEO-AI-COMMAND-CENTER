import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const token = vi.hoisted(() => ({ value: "jeton-secret" as string | null }));
vi.mock("@/services/auth/access-token", () => ({ getAccessToken: async () => token.value }));

import { POST as speak } from "../../../apps/web/src/app/api/voice/speak/route";
import { POST as transcribe } from "../../../apps/web/src/app/api/voice/transcribe/route";

const call = (
  handler: typeof speak,
  init: { origin?: string; body?: string } = {},
): Promise<Response> =>
  handler(
    new Request("http://localhost:3000/api/voice/x", {
      method: "POST",
      headers: { host: "localhost:3000", ...(init.origin ? { origin: init.origin } : {}) },
      body: init.body ?? "{}",
    }),
  );

describe("Relais vocal (/api/voice/*)", () => {
  const upstream = vi.fn();
  beforeEach(() => {
    token.value = "jeton-secret";
    upstream.mockReset().mockResolvedValue(
      new Response(new Uint8Array([1, 2]), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      }),
    );
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [speak, "/voice/speak"],
    [transcribe, "/voice/transcribe"],
  ])("relaie vers %#, avec le jeton côté serveur", async (handler, path) => {
    const response = await call(handler, { body: '{"text":"Bonjour"}' });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const [url, init] = upstream.mock.calls[0] as [URL, RequestInit];
    expect(url.pathname).toBe(path);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer jeton-secret");
    expect(init.body).toBe('{"text":"Bonjour"}');
  });

  it("refuse une autre origine et une session expirée, sans appeler l'API", async () => {
    expect((await call(speak, { origin: "https://evil.example" })).status).toBe(403);
    token.value = null;
    expect((await call(transcribe)).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("API injoignable : 503 propre", async () => {
    upstream.mockRejectedValue(new Error("ECONNREFUSED"));
    const response = await call(speak);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("dependency_unavailable");
  });
});
