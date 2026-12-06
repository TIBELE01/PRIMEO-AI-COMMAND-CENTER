import { createHttpGet, isPrivateAddress } from "@primeo/orchestration";
import { describe, expect, it, vi } from "vitest";

describe("adresses internes (protection SSRF)", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "224.0.0.1",
  ])("%s est privée", (address) => expect(isPrivateAddress(address)).toBe(true));
  it.each(["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111"])(
    "%s est publique",
    (address) => expect(isPrivateAddress(address)).toBe(false),
  );
});

describe("lecture HTTPS sécurisée", () => {
  const ok = (body = "{}") =>
    new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  const get = (fetchImpl: typeof fetch, resolve = async () => ["93.184.216.34"]) =>
    createHttpGet({ fetchImpl, resolve });

  it("lit une API publique et borne la taille", async () => {
    const fetchImpl = vi.fn(async () => ok("x".repeat(100)));
    const result = await get(fetchImpl as never)({
      url: "https://api.exemple.fr/data",
      maxChars: 10,
    });
    expect(result).toMatchObject({
      status: 200,
      body: "xxxxxxxxxx",
      truncated: true,
      contentType: "application/json",
    });
  });

  it.each([
    ["http://api.exemple.fr", /HTTPS/],
    ["https://user:pw@api.exemple.fr", /identifiants/],
    ["pas une url", /invalide/],
    ["https://127.0.0.1/x", /joignable/],
    ["https://[::1]/x", /joignable/],
  ])("refuse %s", async (url, message) => {
    const fetchImpl = vi.fn();
    await expect(get(fetchImpl as never)({ url, maxChars: 10 })).rejects.toThrow(message);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuse un nom qui se résout vers une adresse interne", async () => {
    const fetchImpl = vi.fn();
    await expect(
      get(fetchImpl as never, async () => ["10.0.0.5"])({
        url: "https://interne.exemple.fr",
        maxChars: 10,
      }),
    ).rejects.toThrow(/joignable/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("revalide chaque redirection : une redirection vers le réseau interne est refusée", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://169.254.169.254/latest" },
        }),
    );
    await expect(
      get(fetchImpl as never)({ url: "https://api.exemple.fr", maxChars: 10 }),
    ).rejects.toThrow(/joignable/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("suit une redirection sûre, mais pas indéfiniment", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response(null, { status: 301, headers: { location: "/final" } })
        : ok("fin");
    });
    expect(
      (await get(fetchImpl as never)({ url: "https://api.exemple.fr/a", maxChars: 10 })).body,
    ).toBe("fin");
    const loop = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "/a" } }),
    );
    await expect(
      get(loop as never)({ url: "https://api.exemple.fr/a", maxChars: 10 }),
    ).rejects.toThrow(/redirections/);
  });
});
