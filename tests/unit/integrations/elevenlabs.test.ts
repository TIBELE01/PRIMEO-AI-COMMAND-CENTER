import { createElevenLabsClient, VoiceError } from "@primeo/integrations/external-apis";
import { describe, expect, it } from "vitest";

const KEY = "sk_test_" + "a".repeat(20);

function client(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const requests: { url: string; init: RequestInit }[] = [];
  const service = createElevenLabsClient({
    apiKey: KEY,
    voiceId: "21m00Tcm4TlvDq8ikWAM",
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init: init ?? {} });
      return handler(String(url), init ?? {});
    }) as typeof fetch,
  });
  return { service, requests };
}

describe("client ElevenLabs", () => {
  it("transcrit : multipart avec modèle, langue et fichier, clé dans l'en-tête", async () => {
    const { service, requests } = client(() =>
      Response.json({ text: "  Bonjour  ", language_code: "fra" }),
    );
    const result = await service.transcribe(
      { data: new Uint8Array([1, 2]), mimeType: "audio/webm;codecs=opus" },
      { language: "fr" },
    );
    expect(result).toEqual({ text: "Bonjour", language: "fra" });
    const request = requests[0]!;
    expect(request.url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(new Headers(request.init.headers).get("xi-api-key")).toBe(KEY);
    const form = request.init.body as FormData;
    expect(form.get("model_id")).toBe("scribe_v1");
    expect(form.get("language_code")).toBe("fr");
    expect((form.get("file") as File).name).toBe("message.webm");
  });

  it("synthétise : voix par défaut ou choisie, MP3", async () => {
    const { service, requests } = client(() => new Response(new Uint8Array([7, 8])));
    const speech = await service.synthesize("Bonjour");
    expect(speech).toEqual({ audio: new Uint8Array([7, 8]), mimeType: "audio/mpeg" });
    await service.synthesize("Bonjour", { voiceId: "AbCdEfGhIj1234" });
    expect(requests[0]!.url).toContain(
      "/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM?output_format=mp3_44100_128",
    );
    expect(requests[1]!.url).toContain("/v1/text-to-speech/AbCdEfGhIj1234");
    expect(JSON.parse(String(requests[0]!.init.body))).toMatchObject({
      text: "Bonjour",
      model_id: "eleven_multilingual_v2",
    });
  });

  it("classe les échecs et ne divulgue jamais la clé", async () => {
    const cases = [
      [401, "invalid_key"],
      [429, "quota"],
      [422, "rejected"],
      [503, "unavailable"],
    ] as const;
    for (const [status, failure] of cases) {
      const { service } = client(() => new Response("détail", { status }));
      const error = await service.synthesize("x").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(VoiceError);
      expect((error as VoiceError).failure).toBe(failure);
      expect((error as VoiceError).message).not.toContain(KEY);
    }
  });

  it("traite une panne réseau et une réponse illisible comme « indisponible »", async () => {
    const down = client(() => {
      throw new TypeError("fetch failed");
    });
    await expect(down.service.synthesize("x")).rejects.toMatchObject({ failure: "unavailable" });
    const garbage = client(() => new Response("pas du json", { status: 200 }));
    await expect(
      garbage.service.transcribe({ data: new Uint8Array([1]), mimeType: "audio/webm" }),
    ).rejects.toMatchObject({ failure: "unavailable" });
  });

  it("refuse un identifiant de voix invalide avant tout appel", async () => {
    const { service, requests } = client(() => new Response(new Uint8Array([1])));
    await expect(service.synthesize("x", { voiceId: "../etc" })).rejects.toBeInstanceOf(VoiceError);
    expect(requests).toHaveLength(0);
  });
});
