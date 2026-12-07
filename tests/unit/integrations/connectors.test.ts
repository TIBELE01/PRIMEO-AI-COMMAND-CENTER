import {
  createN8nClient,
  N8nError,
  signPayload,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from "@primeo/integrations/n8n";
import { McpError, openMcpSession, parseRpcBody } from "@primeo/integrations/mcp";
import { createZohoClient, ZohoError } from "@primeo/integrations/zoho";
import { isPrivateAddress } from "@primeo/integrations/net";
import { describe, expect, it, vi } from "vitest";

const SECRET = "s".repeat(40);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

describe("n8n — signature HMAC", () => {
  const now = 1_800_000_000;
  const body = JSON.stringify({ status: "succeeded" });

  it("accepte une signature valide et récente", () => {
    expect(
      verifySignature({
        secret: SECRET,
        timestamp: String(now),
        signature: signPayload(SECRET, now, body),
        body,
        nowSeconds: now + 60,
      }),
    ).toBe(true);
  });

  it("refuse un corps modifié, un mauvais secret, un horodatage périmé et l'absence d'en-têtes", () => {
    const signature = signPayload(SECRET, now, body);
    const check = (over: Partial<Parameters<typeof verifySignature>[0]>) =>
      verifySignature({
        secret: SECRET,
        timestamp: String(now),
        signature,
        body,
        nowSeconds: now,
        ...over,
      });
    expect(check({ body: body + " " })).toBe(false);
    expect(check({ secret: "x".repeat(40) })).toBe(false);
    expect(check({ nowSeconds: now + 301 })).toBe(false);
    expect(check({ signature: undefined })).toBe(false);
    expect(check({ timestamp: undefined })).toBe(false);
    expect(check({ timestamp: "abc" })).toBe(false);
  });
});

describe("n8n — déclenchement", () => {
  const input = {
    path: "primeo/notifier",
    runId: "11111111-1111-4111-8111-111111111111",
    workflow: "notifier",
    input: { message: "Bonjour" },
    callbackUrl: "https://api.exemple.fr/integrations/n8n/callback/x",
    timeoutMs: 5000,
  };

  it("signe la requête, appelle /webhook/{chemin} et renvoie le résultat immédiat", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = init!.headers as Record<string, string>;
      const sent = String(init!.body);
      expect(
        verifySignature({
          secret: SECRET,
          timestamp: headers[TIMESTAMP_HEADER],
          signature: headers[SIGNATURE_HEADER],
          body: sent,
        }),
      ).toBe(true);
      expect(JSON.parse(sent)).toMatchObject({ runId: input.runId, input: { message: "Bonjour" } });
      return json({ status: "succeeded", output: { sent: 2 } });
    });
    const client = createN8nClient({
      baseUrl: "https://n8n.exemple.fr/",
      signingSecret: SECRET,
      fetchImpl: fetchImpl as never,
    });
    const result = await client.trigger(input);
    expect(result).toEqual({
      kind: "final",
      status: "succeeded",
      output: { sent: 2 },
      error: null,
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe("https://n8n.exemple.fr/webhook/primeo/notifier");
  });

  it("traite une réponse sans statut final (ou 202) comme un accusé de réception", async () => {
    const client = createN8nClient({
      baseUrl: "https://n8n.exemple.fr",
      signingSecret: SECRET,
      fetchImpl: (async () => json({ message: "Workflow was started" })) as never,
    });
    expect(await client.trigger(input)).toEqual({ kind: "accepted" });
  });

  it("distingue erreurs définitives (404, 401) et temporaires (500, réseau)", async () => {
    const make = (status: number) =>
      createN8nClient({
        baseUrl: "https://n8n.exemple.fr",
        signingSecret: SECRET,
        fetchImpl: (async () => new Response("x", { status })) as never,
      });
    await expect(make(404).trigger(input)).rejects.toMatchObject({ retryable: false });
    await expect(make(401).trigger(input)).rejects.toMatchObject({ retryable: false });
    await expect(make(500).trigger(input)).rejects.toMatchObject({ retryable: true });
    const down = createN8nClient({
      baseUrl: "https://n8n.exemple.fr",
      signingSecret: SECRET,
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as never,
    });
    await expect(down.trigger(input)).rejects.toMatchObject({ retryable: true });
  });

  it("refuse un chemin de webhook qui sort du préfixe", async () => {
    const client = createN8nClient({ baseUrl: "https://n8n.exemple.fr", signingSecret: SECRET });
    await expect(client.trigger({ ...input, path: "../rest/workflows" })).rejects.toBeInstanceOf(
      N8nError,
    );
  });
});

describe("MCP", () => {
  it("lit une réponse JSON ou un flux SSE", () => {
    expect(
      parseRpcBody("application/json", '{"jsonrpc":"2.0","id":2,"result":{"a":1}}', 2),
    ).toMatchObject({ result: { a: 1 } });
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"b":2}}\n\n';
    expect(parseRpcBody("text/event-stream", sse, 3)).toMatchObject({ result: { b: 2 } });
    expect(parseRpcBody("application/json", "pas du json", 1)).toBeNull();
  });

  /** Faux serveur MCP : vérifie le jeton, suit la session, répond à initialize / tools/list / tools/call. */
  const fakeServer = () => {
    const seen: { method: string; auth: string | null; session: string | null }[] = [];
    const fetchImpl = async (_url: unknown, init?: RequestInit) => {
      const headers = init!.headers as Record<string, string>;
      const message = JSON.parse(String(init!.body)) as {
        id?: number;
        method: string;
        params: { name: string };
      };
      seen.push({
        method: message.method,
        auth: headers.Authorization ?? null,
        session: headers["Mcp-Session-Id"] ?? null,
      });
      if (headers.Authorization !== "Bearer jeton-secret")
        return new Response("no", { status: 401 });
      if (message.method === "notifications/initialized")
        return new Response(null, { status: 202 });
      if (message.method === "initialize") {
        return json(
          { jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18" } },
          200,
          { "mcp-session-id": "sess-1" },
        );
      }
      if (message.method === "tools/list") {
        return json({
          jsonrpc: "2.0",
          id: message.id,
          result: { tools: [{ name: "rechercher", description: "Cherche." }, { name: 3 }] },
        });
      }
      return json({
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: `ok:${message.params.name}` }], isError: false },
      });
    };
    return { fetchImpl: fetchImpl as never, seen };
  };

  it("ouvre une session, liste les outils et appelle un outil avec le jeton Bearer et l'identifiant de session", async () => {
    const server = fakeServer();
    const session = await openMcpSession({
      url: "https://mcp.exemple.fr/api",
      bearerToken: "jeton-secret",
      fetchImpl: server.fetchImpl,
      resolve: async () => ["93.184.216.34"],
    });
    expect((await session.listTools()).map((t) => t.name)).toEqual(["rechercher"]);
    expect(await session.callTool("rechercher", { q: "x" })).toMatchObject({
      text: "ok:rechercher",
      isError: false,
    });
    expect(server.seen.map((s) => s.method)).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
    expect(server.seen.slice(2).every((s) => s.session === "sess-1")).toBe(true);
  });

  it("refuse une adresse interne, le HTTP simple et un jeton rejeté", async () => {
    const server = fakeServer();
    await expect(
      openMcpSession({
        url: "https://interne.exemple.fr/",
        fetchImpl: server.fetchImpl,
        resolve: async () => ["10.0.0.5"],
      }),
    ).rejects.toThrow(/joignable/);
    await expect(
      openMcpSession({ url: "http://mcp.exemple.fr/", fetchImpl: server.fetchImpl }),
    ).rejects.toThrow(/HTTPS/);
    await expect(
      openMcpSession({
        url: "https://mcp.exemple.fr/",
        bearerToken: "mauvais",
        fetchImpl: server.fetchImpl,
        resolve: async () => ["93.184.216.34"],
      }),
    ).rejects.toBeInstanceOf(McpError);
    expect(server.seen.some((s) => s.method === "tools/call")).toBe(false);
  });

  it("classe les adresses privées", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "fd00::1"]) {
      expect(isPrivateAddress(a)).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
  });
});

describe("Zoho", () => {
  const config = {
    clientId: "cid",
    clientSecret: "csecret",
    refreshToken: "rtoken",
    dataCenter: "eu" as const,
    booksOrganizationId: "123456",
  };

  const make = (routes: (url: string, init: RequestInit) => Response | Promise<Response>) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).includes("/oauth/v2/token")) {
        return json({ access_token: `at-${calls.length}`, expires_in: 3600 });
      }
      return routes(String(url), init ?? {});
    };
    return { client: createZohoClient({ ...config, fetchImpl: fetchImpl as never }), calls };
  };

  it("renouvelle le jeton avec le jeton de rafraîchissement, sur le bon centre de données, et le réutilise", async () => {
    const { client, calls } = make(() => json({ data: [{ id: "1", Last_Name: "Durand" }] }));
    const first = await client.crmSearch({ module: "Contacts", word: "Durand" });
    await client.crmSearch({ module: "Leads", email: "a@b.fr" });
    expect(first.records[0]).toMatchObject({ Last_Name: "Durand" });
    expect(calls.filter((c) => c.url.includes("/oauth/v2/token"))).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://accounts.zoho.eu/oauth/v2/token");
    expect(String(calls[0]!.init.body)).toContain("grant_type=refresh_token");
    expect(calls[1]!.url).toContain("https://www.zohoapis.eu/crm/v6/Contacts/search?");
    expect((calls[1]!.init.headers as Record<string, string>).Authorization).toMatch(
      /^Zoho-oauthtoken at-/,
    );
  });

  it("exige un seul critère de recherche et un identifiant valide", async () => {
    const { client } = make(() => json({}));
    await expect(client.crmSearch({ module: "Leads" })).rejects.toBeInstanceOf(ZohoError);
    await expect(
      client.crmSearch({ module: "Leads", word: "a", email: "b" }),
    ).rejects.toBeInstanceOf(ZohoError);
    await expect(client.crmGetRecord("Leads", "../x")).rejects.toThrow(/invalide/);
  });

  it("crée un enregistrement, et rapporte un refus de Zoho", async () => {
    const ok = make((_u, init) => {
      expect(JSON.parse(String(init.body))).toEqual({ data: [{ Last_Name: "Neuf" }], trigger: [] });
      return json({ data: [{ code: "SUCCESS", details: { id: "9988776655" } }] });
    });
    expect(await ok.client.crmCreateRecord("Leads", { Last_Name: "Neuf" })).toEqual({
      id: "9988776655",
      module: "Leads",
    });
    const refused = make(() =>
      json({ data: [{ code: "MANDATORY_NOT_FOUND", message: "required field not found" }] }),
    );
    await expect(refused.client.crmCreateRecord("Leads", {})).rejects.toThrow(/refusé/);
  });

  it("liste les factures Books (champs réduits) et exige l'organisation", async () => {
    const { client, calls } = make(() =>
      json({
        invoices: [
          {
            invoice_id: "1",
            invoice_number: "F-1",
            customer_name: "ACME",
            status: "overdue",
            total: 100,
            balance: 100,
            secret: "x",
          },
        ],
      }),
    );
    const result = await client.booksListInvoices({ status: "overdue", limit: 5 });
    expect(result.invoices[0]).toMatchObject({ invoice_number: "F-1", status: "overdue" });
    expect(result.invoices[0]).not.toHaveProperty("secret");
    const url = calls.at(-1)!.url;
    expect(url).toContain("organization_id=123456");
    expect(url).toContain("status=overdue");
    const noOrg = createZohoClient({ ...config, booksOrganizationId: undefined });
    await expect(noOrg.booksListInvoices({})).rejects.toThrow(/ZOHO_BOOKS_ORGANIZATION_ID/);
  });

  it("renouvelle une fois le jeton sur 401, puis abandonne", async () => {
    let attempts = 0;
    const { client } = make(() => {
      attempts += 1;
      return attempts === 1 ? new Response("{}", { status: 401 }) : json({ data: [] });
    });
    expect((await client.crmSearch({ module: "Leads", word: "x" })).count).toBe(0);
    const always = make(() => new Response("{}", { status: 401 }));
    await expect(always.client.crmSearch({ module: "Leads", word: "x" })).rejects.toThrow(/jeton/);
  });

  it("check() n'échoue jamais : il rapporte l'état", async () => {
    const bad = createZohoClient({
      ...config,
      fetchImpl: (async () => json({ error: "invalid_code" }, 400)) as never,
    });
    const result = await bad.check();
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/invalid_code/);
  });
});
