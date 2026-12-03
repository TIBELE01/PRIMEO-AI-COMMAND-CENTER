// @vitest-environment jsdom
import { MAX_CLIENT_ERROR_BODY_BYTES } from "@primeo/shared";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorMonitor } from "../../../apps/web/src/components/error-monitor";
import {
  createRateLimiter,
  forwardClientError,
} from "../../../apps/web/src/services/monitoring/forward-client-error";
import {
  reportClientError,
  resetReportedErrors,
} from "../../../apps/web/src/services/monitoring/report-client-error";

const valid = { name: "TypeError", message: "boom", kind: "window-error", route: "/missions" };

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/client-errors", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("forwardClientError (serveur web)", () => {
  const apiOk = () => vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));

  it("valide puis transmet le rapport à l'API", async () => {
    const fetchImpl = apiOk();
    const response = await forwardClientError(post(valid), {
      apiUrl: "http://api.test",
      allow: () => true,
      fetchImpl,
    });
    expect(response.status).toBe(202);
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://api.test/client-errors",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it.each([
    ["JSON invalide", "{pas json"],
    ["champ inconnu", { ...valid, extra: 1 }],
    ["route absolue", { ...valid, route: "https://x.test" }],
  ])("refuse %s sans appeler l'API", async (_label, body) => {
    const fetchImpl = apiOk();
    const response = await forwardClientError(post(body), {
      apiUrl: "http://api.test",
      allow: () => true,
      fetchImpl,
    });
    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuse un corps trop volumineux (déclaré ou réel)", async () => {
    const fetchImpl = apiOk();
    const deps = { apiUrl: "http://api.test", allow: () => true, fetchImpl };
    expect(
      (
        await forwardClientError(
          post(valid, { "content-length": String(MAX_CLIENT_ERROR_BODY_BYTES + 1) }),
          deps,
        )
      ).status,
    ).toBe(413);
    expect(
      (await forwardClientError(post("x".repeat(MAX_CLIENT_ERROR_BODY_BYTES + 1)), deps)).status,
    ).toBe(413);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("limite le débit par client", async () => {
    const allow = createRateLimiter(2, 60_000);
    const deps = { apiUrl: "http://api.test", allow, fetchImpl: apiOk() };
    const headers = { "x-forwarded-for": "203.0.113.9, 10.0.0.1" };
    const statuses = [];
    for (let i = 0; i < 3; i += 1)
      statuses.push((await forwardClientError(post(valid, headers), deps)).status);
    expect(statuses).toEqual([202, 202, 429]);
    // Un autre client n'est pas pénalisé.
    expect(
      (await forwardClientError(post(valid, { "x-forwarded-for": "198.51.100.4" }), deps)).status,
    ).toBe(202);
  });

  it("répond 502 et journalise quand l'API est injoignable, sans lever", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNREFUSED"));
    const response = await forwardClientError(post(valid), {
      apiUrl: "http://api.test",
      allow: () => true,
      fetchImpl,
    });
    expect(response.status).toBe(502);
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it("le limiteur oublie les anciennes requêtes", () => {
    let now = 0;
    const allow = createRateLimiter(1, 1000, () => now);
    expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(false);
    now = 1500;
    expect(allow("a")).toBe(true);
  });
});

describe("reportClientError et ErrorMonitor (navigateur)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetReportedErrors();
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("envoie un rapport borné vers le serveur, sans paramètres d'URL", () => {
    reportClientError(new TypeError("x est indéfini"), { kind: "error-boundary", digest: "d123" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/client-errors");
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body as string)).toMatchObject({
      name: "TypeError",
      message: "x est indéfini",
      kind: "error-boundary",
      digest: "d123",
      route: "/",
    });
  });

  it("n'envoie pas deux fois la même erreur et plafonne à 20 par session", () => {
    reportClientError(new Error("même"), { kind: "window-error" });
    reportClientError(new Error("même"), { kind: "window-error" });
    expect(fetchMock).toHaveBeenCalledOnce();
    for (let i = 0; i < 40; i += 1)
      reportClientError(new Error(`distincte ${i}`), { kind: "window-error" });
    expect(fetchMock.mock.calls.length).toBe(20);
  });

  it("accepte une valeur levée qui n'est pas une Error", () => {
    reportClientError("texte", { kind: "unhandled-rejection" });
    expect(
      JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string).message,
    ).toBe("texte");
  });

  it("ne lève jamais, même si l'envoi échoue", async () => {
    fetchMock.mockRejectedValue(new Error("hors ligne"));
    expect(() => reportClientError(new Error("a"), { kind: "window-error" })).not.toThrow();
    fetchMock.mockImplementation(() => {
      throw new Error("fetch indisponible");
    });
    expect(() => reportClientError(new Error("b"), { kind: "window-error" })).not.toThrow();
  });

  it("ErrorMonitor remonte les exceptions globales et les promesses rejetées, puis se désinstalle", () => {
    const { unmount } = render(<ErrorMonitor />);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("exception globale") }));
    const rejection = new Event("unhandledrejection") as PromiseRejectionEvent;
    Object.assign(rejection, { reason: new Error("promesse rejetée") });
    window.dispatchEvent(rejection);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const kinds = fetchMock.mock.calls.map(
      (call) => JSON.parse((call[1] as RequestInit).body as string).kind,
    );
    expect(kinds).toEqual(["window-error", "unhandled-rejection"]);

    unmount();
    // Plus aucun écouteur de l'application : on neutralise le rapport natif de jsdom pour ce test.
    const silence = (event: Event) => event.preventDefault();
    window.addEventListener("error", silence);
    window.dispatchEvent(
      new ErrorEvent("error", { error: new Error("après démontage"), cancelable: true }),
    );
    window.removeEventListener("error", silence);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ErrorMonitor ignore les erreurs de chargement de ressource sans objet d'erreur", () => {
    render(<ErrorMonitor />);
    window.dispatchEvent(new ErrorEvent("error", { message: "Script error." }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
