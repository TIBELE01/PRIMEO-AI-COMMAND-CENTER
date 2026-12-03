import { unreadCountSchema } from "@primeo/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getAccessToken = vi.fn<() => Promise<string | null>>();
vi.mock("@/services/auth/access-token", () => ({ getAccessToken: () => getAccessToken() }));

const { ApiError, callApi } = await import("../../../apps/web/src/services/api/client");
const { runAction } = await import("../../../apps/web/src/services/api/action-result");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("callApi", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    getAccessToken.mockResolvedValue("jeton-test");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("transmet le jeton, la requête et le corps, et valide la réponse", async () => {
    fetchMock.mockResolvedValue(json({ unreadCount: 3 }));
    const result = await callApi("/x", {
      schema: unreadCountSchema,
      method: "POST",
      query: { a: 1, b: undefined },
      body: { z: 1 },
    });
    expect(result).toEqual({ unreadCount: 3 });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.pathname).toBe("/x");
    expect(url.searchParams.get("a")).toBe("1");
    expect(url.searchParams.has("b")).toBe(false);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer jeton-test");
    expect(init.body).toBe('{"z":1}');
  });

  it("sans session, n'appelle pas l'API et lève une erreur 401 explicite", async () => {
    getAccessToken.mockResolvedValue(null);
    await expect(callApi("/x", { schema: unreadCountSchema })).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("convertit une erreur de l'API en ApiError (code, message, référence, champs)", async () => {
    fetchMock.mockResolvedValue(
      json(
        {
          error: "validation_error",
          message: "Requête invalide.",
          requestId: "req-1",
          details: [{ field: "limit", message: "trop grand" }],
        },
        400,
      ),
    );
    const error = await callApi("/x", { schema: unreadCountSchema }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: "validation_error",
      userMessage: "Requête invalide.",
      requestId: "req-1",
      details: [{ field: "limit", message: "trop grand" }],
    });
    expect((error as InstanceType<typeof ApiError>).isClientFault).toBe(true);
  });

  it("gère une réponse d'erreur qui n'est pas du JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>502</html>", { status: 502 }));
    await expect(callApi("/x", { schema: unreadCountSchema })).rejects.toMatchObject({
      status: 502,
      code: "http_error",
    });
  });

  it("signale une API injoignable", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(callApi("/x", { schema: unreadCountSchema })).rejects.toMatchObject({
      status: null,
      code: "api_unreachable",
    });
  });

  it("refuse une réponse non conforme au contrat (jamais de donnée non vérifiée)", async () => {
    fetchMock.mockResolvedValue(json({ unreadCount: "beaucoup" }));
    await expect(callApi("/x", { schema: unreadCountSchema })).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("runAction", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("renvoie les données en cas de succès", async () => {
    expect(await runAction("t", "échec", async () => 42)).toEqual({ ok: true, data: 42 });
  });

  it("montre le message de l'API et les champs pour une erreur d'usage (4xx)", async () => {
    const result = await runAction("t", "échec", async () => {
      throw new ApiError({
        status: 400,
        code: "validation_error",
        message: "m",
        userMessage: "Requête invalide.",
        details: [{ field: "fullName", message: "Trop court." }],
      });
    });
    expect(result).toEqual({
      ok: false,
      message: "Requête invalide.",
      fieldErrors: { fullName: "Trop court." },
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("remplace une panne (5xx, réseau, bug) par le message générique et journalise", async () => {
    const result = await runAction("t", "Message générique.", async () => {
      throw new ApiError({
        status: 500,
        code: "internal_error",
        message: "détail interne",
        userMessage: "détail interne",
        requestId: "req-9",
      });
    });
    expect(result).toEqual({ ok: false, message: "Message générique." });
    expect(console.error).toHaveBeenCalledWith(
      "[t] échec d'une action serveur",
      expect.objectContaining({ code: "internal_error", requestId: "req-9" }),
    );
  });

  it("une session expirée garde son message (reconnexion nécessaire)", async () => {
    const result = await runAction("t", "générique", async () => {
      throw new ApiError({
        status: 401,
        code: "unauthorized",
        message: "m",
        userMessage: "Reconnectez-vous.",
      });
    });
    expect(result).toEqual({ ok: false, message: "Reconnectez-vous." });
  });

  it("une exception inattendue ne remonte jamais au navigateur", async () => {
    const result = await runAction("t", "générique", async () => {
      throw new Error("bug");
    });
    expect(result).toEqual({ ok: false, message: "générique" });
  });
});
