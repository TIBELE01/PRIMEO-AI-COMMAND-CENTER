import {
  createLogSink,
  createNotificationSink,
  createSupabaseErrorSink,
  ErrorReporter,
  installProcessHandlers,
  type ErrorEvent,
  type ErrorSink,
} from "@primeo/integrations/monitoring";
import { createServiceClient } from "@primeo/integrations/supabase";
import { describe, expect, it, vi } from "vitest";

// Valeurs factices assemblées à l'exécution (aucun littéral de clé dans le dépôt).
const FAKE_KEY = "sb_secret_" + "abcdefghijklmnop123456";
const TEST_SERVICE_KEY = "sb_secret_" + "testtesttesttest";

function setup(options: { dedupeWindowMs?: number; maxPerMinute?: number; sink?: ErrorSink } = {}) {
  const events: ErrorEvent[] = [];
  let time = 1_000_000;
  const failures: string[] = [];
  const reporter = new ErrorReporter({
    source: "workers",
    sinks: [options.sink ?? { name: "memoire", handle: (event) => void events.push(event) }],
    ...(options.dedupeWindowMs !== undefined ? { dedupeWindowMs: options.dedupeWindowMs } : {}),
    ...(options.maxPerMinute !== undefined ? { maxPerMinute: options.maxPerMinute } : {}),
    onSinkFailure: (name) => failures.push(name),
    now: () => time,
  });
  return { reporter, events, failures, advance: (ms: number) => (time += ms) };
}

describe("ErrorReporter", () => {
  it("transmet un événement complet, purgé des secrets", async () => {
    const { reporter, events } = setup();
    const error = new Error(`clé ${FAKE_KEY} refusée`);
    expect(
      reporter.report(error, {
        requestId: "r1",
        route: "/x",
        context: { token: "Bearer abcdefghijklmnopqrstuvwxyz" },
      }),
    ).toBe("reported");
    await reporter.flush();
    const [event] = events;
    expect(event).toMatchObject({
      source: "workers",
      severity: "error",
      requestId: "r1",
      route: "/x",
      occurrences: 1,
    });
    expect(JSON.stringify(event)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(event)).not.toContain("abcdefghijklmnopqrstuvwxyz");
  });

  it("regroupe les répétitions dans la fenêtre et en indique le nombre ensuite", async () => {
    const { reporter, events, advance } = setup({ dedupeWindowMs: 60_000 });
    expect(reporter.report(new Error("panne 1"))).toBe("reported");
    expect(reporter.report(new Error("panne 2"))).toBe("deduplicated");
    expect(reporter.report(new Error("panne 3"))).toBe("deduplicated");
    advance(61_000);
    expect(reporter.report(new Error("panne 4"))).toBe("reported");
    await reporter.flush();
    expect(events.map((event) => event.occurrences)).toEqual([1, 3]);
  });

  it("plafonne le débit pour ne pas saturer la base en cas de boucle d'erreurs", () => {
    const { reporter, advance } = setup({ dedupeWindowMs: 0, maxPerMinute: 3 });
    const outcomes = Array.from({ length: 5 }, (_, index) =>
      reporter.report(new Error(`e${"a".repeat(index)}`)),
    );
    expect(outcomes).toEqual(["reported", "reported", "reported", "rate_limited", "rate_limited"]);
    advance(61_000);
    expect(reporter.report(new Error("après"))).toBe("reported");
  });

  it("ne lève jamais quand un puits échoue, et garde les autres puits actifs", async () => {
    const received: ErrorEvent[] = [];
    const reporter = new ErrorReporter({
      source: "api",
      sinks: [
        { name: "casse", handle: () => Promise.reject(new Error("base hors service")) },
        {
          name: "synchrone-casse",
          handle: () => {
            throw new Error("boom");
          },
        },
        { name: "ok", handle: (event) => void received.push(event) },
      ],
      onSinkFailure: () => {
        throw new Error("même le rappel échoue");
      },
    });
    expect(() => reporter.report(new Error("origine"))).not.toThrow();
    await reporter.flush();
    expect(received).toHaveLength(1);
  });

  it("borne la taille des messages et du contexte", async () => {
    const { reporter, events } = setup();
    reporter.report(new Error("m".repeat(10_000)), { context: { gros: "g".repeat(10_000) } });
    await reporter.flush();
    expect(events[0]?.message.length).toBeLessThanOrEqual(2000);
    expect(events[0]?.context).toEqual({ truncated: true });
  });

  it("tolère un contexte circulaire", async () => {
    const { reporter, events } = setup();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    reporter.report(new Error("c"), { context: circular });
    await reporter.flush();
    expect(events[0]?.context).toEqual({ unserializable: true });
  });
});

describe("puits", () => {
  it("le puits de journal écrit une ligne structurée (fatal si disponible)", () => {
    const logger = { error: vi.fn(), fatal: vi.fn() };
    const sink = createLogSink(logger);
    const base = {
      fingerprint: "f",
      source: "api",
      name: "Error",
      message: "m",
      occurrences: 1,
      context: {},
      occurredAt: "2026-12-03T10:00:00Z",
    } as const;
    void sink.handle({ ...base, severity: "error" });
    void sink.handle({ ...base, severity: "fatal" });
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.fatal).toHaveBeenCalledOnce();
  });

  it("le puits Supabase insère dans error_events avec la clé de service", async () => {
    const requests: { url: string; body: unknown; apikey: string | null }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      requests.push({
        url: request.url,
        body: await request.json(),
        apikey: request.headers.get("apikey"),
      });
      return new Response(null, { status: 201 });
    };
    const client = createServiceClient({
      url: "https://projet.supabase.co",
      secretKey: TEST_SERVICE_KEY,
      fetch: fakeFetch,
    });
    const { reporter } = setup({ sink: createSupabaseErrorSink(client) });
    reporter.report(new Error("panne"), { requestId: "r1", severity: "fatal" });
    await reporter.flush();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("https://projet.supabase.co/rest/v1/error_events");
    expect(requests[0]?.apikey).toBe(TEST_SERVICE_KEY);
    expect(requests[0]?.body).toMatchObject({
      source: "workers",
      severity: "fatal",
      request_id: "r1",
      message: "panne",
    });
  });

  it("une erreur renvoyée par la base fait échouer le puits (et est donc consignée)", async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "permission denied" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    const client = createServiceClient({
      url: "https://projet.supabase.co",
      secretKey: TEST_SERVICE_KEY,
      fetch: fakeFetch,
    });
    const { reporter, failures } = setup({ sink: createSupabaseErrorSink(client) });
    reporter.report(new Error("x"));
    await reporter.flush();
    expect(failures).toEqual(["supabase"]);
  });

  it("le puits de notification ne notifie que les erreurs fatales, une fois par heure et par type", async () => {
    const publish = vi.fn().mockResolvedValue(undefined);
    const { reporter, advance } = setup({
      sink: createNotificationSink({ publish }),
      dedupeWindowMs: 0,
    });
    reporter.report(new Error("simple"));
    reporter.report(new Error("grave"), { severity: "fatal" });
    await reporter.flush();
    expect(publish).toHaveBeenCalledOnce();
    const [draft, audience] = publish.mock.calls[0] as [Record<string, string>, string];
    expect(audience).toBe("executives");
    expect(draft).toMatchObject({ type: "alert", severity: "critical", linkPath: "/activity" });
    expect(draft.dedupeKey).toMatch(/^error:[0-9a-f]{8}:\d{10}$/);
    void advance;
  });
});

describe("installProcessHandlers", () => {
  function fakeProcess() {
    const handlers = new Map<string, (value: unknown) => void>();
    return {
      handlers,
      target: {
        on: (event: string, handler: (value: unknown) => void) => handlers.set(event, handler),
        off: (event: string) => handlers.delete(event),
      } as never,
    };
  }

  it("rapporte une exception non gérée comme fatale puis arrête le processus (code 1)", async () => {
    const { reporter, events } = setup();
    const { handlers, target } = fakeProcess();
    const exit = vi.fn();
    const logger = { fatal: vi.fn() };
    installProcessHandlers({ reporter, logger, exit, target });
    handlers.get("uncaughtException")?.(new Error("plantage"));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(events[0]).toMatchObject({ severity: "fatal", message: "plantage" });
    expect(events[0]?.context).toMatchObject({ kind: "uncaughtException" });
    expect(logger.fatal).toHaveBeenCalled();
  });

  it("traite une promesse rejetée non gérée (même non-Error) comme fatale", async () => {
    const { reporter, events } = setup();
    const { handlers, target } = fakeProcess();
    const exit = vi.fn();
    installProcessHandlers({ reporter, logger: { fatal: vi.fn() }, exit, target });
    handlers.get("unhandledRejection")?.("raison texte");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(events[0]?.message).toBe("raison texte");
  });

  it("quitte quand même si le puits est bloqué (délai maximal)", async () => {
    const blocked: ErrorSink = { name: "bloque", handle: () => new Promise(() => undefined) };
    const { reporter } = setup({ sink: blocked });
    const { handlers, target } = fakeProcess();
    const exit = vi.fn();
    installProcessHandlers({
      reporter,
      logger: { fatal: vi.fn() },
      exit,
      target,
      flushTimeoutMs: 50,
    });
    handlers.get("uncaughtException")?.(new Error("x"));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1), { timeout: 1000 });
  });

  it("une seconde erreur pendant l'arrêt force la sortie immédiate", () => {
    const { reporter } = setup();
    const { handlers, target } = fakeProcess();
    const exit = vi.fn();
    installProcessHandlers({
      reporter,
      logger: { fatal: vi.fn() },
      exit,
      target,
      flushTimeoutMs: 5000,
    });
    handlers.get("uncaughtException")?.(new Error("1"));
    handlers.get("uncaughtException")?.(new Error("2"));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("le désabonnement retire les gestionnaires", () => {
    const { reporter } = setup();
    const { handlers, target } = fakeProcess();
    const dispose = installProcessHandlers({
      reporter,
      logger: { fatal: vi.fn() },
      exit: vi.fn(),
      target,
    });
    expect(handlers.size).toBe(2);
    dispose();
    expect(handlers.size).toBe(0);
  });
});
