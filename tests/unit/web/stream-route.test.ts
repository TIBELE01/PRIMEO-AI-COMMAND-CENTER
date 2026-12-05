import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const token = vi.hoisted(() => ({ value: "jeton-secret" as string | null }));
vi.mock("@/services/auth/access-token", () => ({ getAccessToken: async () => token.value }));

import { POST } from "../../../apps/web/src/app/api/stream/[...path]/route";

const ID = "11111111-1111-4111-8111-111111111111";
const post = (path: string, init: { origin?: string; body?: string } = {}) =>
  POST(
    new Request(`http://localhost:3000/api/stream/${path}`, {
      method: "POST",
      headers: { host: "localhost:3000", ...(init.origin ? { origin: init.origin } : {}) },
      body: init.body ?? "{}",
    }),
    { params: Promise.resolve({ path: path.split("/") }) },
  );

describe("Relais du flux de communication (/api/stream)", () => {
  const upstream = vi.fn();
  beforeEach(() => {
    token.value = "jeton-secret";
    upstream.mockReset().mockResolvedValue(
      new Response('data: {"type":"done"}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    );
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [`agents/${ID}`, `/agents/${ID}/invoke/stream`],
    [`conversations/${ID}/messages`, `/conversations/${ID}/messages`],
    [`conversations/${ID}/consolidate`, `/conversations/${ID}/consolidate`],
    [`conversations/${ID}/deliverable`, `/conversations/${ID}/deliverable`],
    [`conversations/${ID}/regenerate`, `/conversations/${ID}/regenerate`],
    [`conversations/${ID}/edit`, `/conversations/${ID}/edit`],
    ["missions", "/missions/team"],
  ])("relaie %s vers l'API avec le jeton, sans le divulguer", async (path, target) => {
    const response = await post(path, { body: '{"message":"Bonjour"}' });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).toContain('"type":"done"');
    const [url, options] = upstream.mock.calls[0]!;
    expect(String(url)).toBe(`http://localhost:4000${target}`);
    expect(options.method).toBe("POST");
    expect(options.body).toBe('{"message":"Bonjour"}');
    expect(options.headers.Authorization).toBe("Bearer jeton-secret");
  });

  it("refuse tout chemin hors liste blanche, sans appeler l'API", async () => {
    for (const path of [
      "agents",
      "agents/pas-un-id",
      `agents/${ID}/../../files`,
      `conversations/${ID}/participants`,
      "files",
      "missions/x",
    ]) {
      expect((await post(path)).status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuse une autre origine et une session absente", async () => {
    expect((await post(`agents/${ID}`, { origin: "https://pirate.example" })).status).toBe(403);
    expect((await post(`agents/${ID}`, { origin: "http://localhost:3000" })).status).toBe(200);
    token.value = null;
    const response = await post(`agents/${ID}`);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "unauthorized" });
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("transmet tel quel le refus de l'API (statut et message) et signale une API injoignable", async () => {
    upstream.mockResolvedValueOnce(
      Response.json({ error: "forbidden", message: "Pas le droit." }, { status: 403 }),
    );
    const refused = await post(`agents/${ID}`);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ message: "Pas le droit." });
    upstream.mockRejectedValueOnce(new TypeError("fetch failed"));
    const down = await post(`agents/${ID}`);
    expect(down.status).toBe(503);
  });
});
