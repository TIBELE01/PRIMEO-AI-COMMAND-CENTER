import { ErrorReporter, type ErrorEvent } from "@primeo/integrations/monitoring";
import { AppError } from "@primeo/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";

// Clé factice assemblée à l'exécution : aucun littéral ressemblant à une vraie clé dans le dépôt.
const SECRET = "sb_secret_" + "abcdefghijklmnop123456";

describe("API — gestion des erreurs", () => {
  const events: ErrorEvent[] = [];
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    const reporter = new ErrorReporter({
      source: "api",
      sinks: [{ name: "memoire", handle: (event) => void events.push(event) }],
      dedupeWindowMs: 0,
    });
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        APP_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "https://projet.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      { errorReporter: reporter },
    );
    app.get("/test/boom", async () => {
      throw new Error(`échec de connexion avec ${SECRET}`);
    });
    app.get("/test/refus", async () => {
      throw new AppError("forbidden", "détail technique interne");
    });
    app.get("/test/rejet-brut", async () => {
      throw "texte brut";
    });
    app.post("/test/json", async () => ({ ok: true }));
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("une erreur interne renvoie un message sûr, sans détail ni secret, avec l'identifiant de requête", async () => {
    events.length = 0;
    const response = await app.inject({ method: "GET", url: "/test/boom" });
    expect(response.statusCode).toBe(500);
    const body = response.json<{ error: string; message: string; requestId: string }>();
    expect(body.error).toBe("internal_error");
    expect(body.message).toBe(
      "Une erreur inattendue est survenue. L'équipe technique en a été informée.",
    );
    expect(response.body).not.toContain("sb_secret");
    expect(response.body).not.toContain("connexion");
    expect(body.requestId).toBe(response.headers["x-request-id"]);
  });

  it("rapporte l'erreur interne avec son contexte, sans secret", async () => {
    events.length = 0;
    const response = await app.inject({ method: "GET", url: "/test/boom" });
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.source).toBe("api");
    expect(event?.route).toBe("/test/boom");
    expect(event?.requestId).toBe(response.headers["x-request-id"]);
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(event?.message).toContain("[secret masqué]");
  });

  it("une erreur d'usage (403) n'est pas rapportée et ne divulgue pas son détail", async () => {
    events.length = 0;
    const response = await app.inject({ method: "GET", url: "/test/refus" });
    expect(response.statusCode).toBe(403);
    expect(response.json<{ error: string }>().error).toBe("forbidden");
    expect(response.body).not.toContain("technique");
    expect(events).toHaveLength(0);
  });

  it("une valeur levée qui n'est pas une Error est traitée comme une erreur interne", async () => {
    events.length = 0;
    const response = await app.inject({ method: "GET", url: "/test/rejet-brut" });
    expect(response.statusCode).toBe(500);
    expect(events).toHaveLength(1);
    expect(events[0]?.message).toBe("texte brut");
  });

  it("un corps JSON invalide donne 400 validation_error, sans rapport", async () => {
    events.length = 0;
    const response = await app.inject({
      method: "POST",
      url: "/test/json",
      headers: { "content-type": "application/json" },
      payload: "{pas du json",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ error: string }>().error).toBe("validation_error");
    expect(events).toHaveLength(0);
  });

  it("une route inconnue renvoie 404 avec identifiant de requête", async () => {
    const response = await app.inject({ method: "GET", url: "/nexiste-pas?jeton=abc" });
    expect(response.statusCode).toBe(404);
    const body = response.json<{ error: string; message: string; requestId: string }>();
    expect(body.error).toBe("not_found");
    expect(body.message).not.toContain("jeton");
    expect(body.requestId).toBeTruthy();
  });

  it("reprend un identifiant de requête bien formé et en génère un sinon", async () => {
    const good = await app.inject({
      method: "GET",
      url: "/health",
      headers: { "x-request-id": "req-abcdef123456" },
    });
    expect(good.headers["x-request-id"]).toBe("req-abcdef123456");
    const bad = await app.inject({
      method: "GET",
      url: "/health",
      headers: { "x-request-id": "<script>alert(1)</script>" },
    });
    expect(bad.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("API — réception des erreurs du navigateur", () => {
  const events: ErrorEvent[] = [];
  let app: Awaited<ReturnType<typeof buildApp>>;
  const valid = {
    name: "TypeError",
    message: "x is undefined",
    kind: "window-error",
    route: "/missions",
  };

  beforeAll(async () => {
    const reporter = new ErrorReporter({
      source: "web-client",
      sinks: [{ name: "memoire", handle: (event) => void events.push(event) }],
      dedupeWindowMs: 0,
      maxPerMinute: 1000,
    });
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        APP_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "https://projet.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      { errorReporter: reporter },
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("accepte un rapport valide sans authentification et le transmet au rapporteur", async () => {
    events.length = 0;
    const response = await app.inject({ method: "POST", url: "/client-errors", payload: valid });
    expect(response.statusCode).toBe(202);
    expect(events).toHaveLength(1);
    expect(events[0]?.route).toBe("/missions");
    expect(events[0]?.context).toMatchObject({ origin: "web-client", kind: "window-error" });
  });

  it("purge les secrets d'un rapport client avant stockage", async () => {
    events.length = 0;
    await app.inject({
      method: "POST",
      url: "/client-errors",
      payload: { ...valid, message: `jeton ${SECRET}` },
    });
    expect(JSON.stringify(events)).not.toContain(SECRET);
  });

  it.each([
    ["un champ inconnu", { ...valid, admin: true }],
    ["un type de rapport inconnu", { ...valid, kind: "autre" }],
    ["une route absolue", { ...valid, route: "https://evil.test" }],
    ["un message démesuré", { ...valid, message: "x".repeat(1001) }],
  ])("refuse %s", async (_label, payload) => {
    events.length = 0;
    const response = await app.inject({ method: "POST", url: "/client-errors", payload });
    expect(response.statusCode).toBe(400);
    expect(events).toHaveLength(0);
  });

  it("refuse un corps trop volumineux (413)", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/client-errors",
      payload: { ...valid, stack: "x".repeat(40_000) },
    });
    expect(response.statusCode).toBe(413);
  });

  it("limite le débit par client (429 au-delà de 30 par minute)", async () => {
    let last = 0;
    for (let index = 0; index < 35; index += 1) {
      const response = await app.inject({ method: "POST", url: "/client-errors", payload: valid });
      last = response.statusCode;
    }
    expect(last).toBe(429);
  });
});

describe("API — garde d'authentification et pannes d'infrastructure", () => {
  const events: ErrorEvent[] = [];
  let app: Awaited<ReturnType<typeof buildApp>>;

  async function appWith(verify: () => Promise<never>) {
    events.length = 0;
    const reporter = new ErrorReporter({
      source: "api",
      sinks: [{ name: "memoire", handle: (event) => void events.push(event) }],
      dedupeWindowMs: 0,
    });
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        APP_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "https://projet.supabase.co",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      { errorReporter: reporter, verifyAccessToken: verify },
    );
    await app.ready();
    return app.inject({ method: "GET", url: "/me", headers: { authorization: "Bearer abc" } });
  }

  afterAll(async () => {
    await app?.close();
  });

  it("un jeton refusé donne 401 sans rapport d'erreur", async () => {
    const { errors } = await import("jose");
    const response = await appWith(() =>
      Promise.reject(new errors.JWTExpired("expiré", {} as never)),
    );
    expect(response.statusCode).toBe(401);
    expect(events).toHaveLength(0);
    await app.close();
  });

  it("une panne des clés publiques donne 503 et est rapportée (pas un faux « session expirée »)", async () => {
    const { errors } = await import("jose");
    const response = await appWith(() => Promise.reject(new errors.JWKSTimeout()));
    expect(response.statusCode).toBe(503);
    expect(response.json<{ error: string }>().error).toBe("dependency_unavailable");
    expect(events).toHaveLength(1);
    await app.close();
  });

  it("une erreur inattendue du vérificateur donne 503 et est rapportée", async () => {
    const response = await appWith(() => Promise.reject(new TypeError("fetch failed")));
    expect(response.statusCode).toBe(503);
    expect(events).toHaveLength(1);
  });
});
