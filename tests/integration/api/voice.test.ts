import type { VoiceService } from "@primeo/integrations/external-apis";
import { VoiceError, createElevenLabsClient } from "@primeo/integrations/external-apis";
import type { AccessStore } from "@primeo/integrations/supabase";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const env = parseApiEnv({
  NODE_ENV: "test",
  NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
});

const AUDIO = Buffer.from("fake-webm-audio").toString("base64");

describe("API — voix (ElevenLabs)", () => {
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
  const calls: unknown[] = [];

  const base = () => ({
    verifyAccessToken: auth.verifyAccessToken,
    loadUserProfile: auth.loadUserProfile,
    createAccessStore: (token: string) =>
      ({
        async myPermissions() {
          return decodeJwt(token).sub === EXECUTIVE_ID
            ? ["agents.read", "agents.manage", "agents.invoke"]
            : ["agents.read"];
        },
      }) as unknown as AccessStore,
  });
  const pdg = async () => ({ authorization: `Bearer ${await auth.token(EXECUTIVE_ID)}` });
  const observer = async () => ({ authorization: `Bearer ${await auth.token(OBSERVER_ID)}` });

  const fake: VoiceService = {
    async transcribe(input, options) {
      calls.push({ transcribe: { bytes: input.data.byteLength, mime: input.mimeType, options } });
      return { text: "Bonjour directeur", language: "fr" };
    },
    async synthesize(text, options) {
      calls.push({ synthesize: { text, options } });
      return { audio: new Uint8Array([1, 2, 3]), mimeType: "audio/mpeg" };
    },
  };

  const make = async (voice: VoiceService | null) => {
    const app = await buildApp(env, { ...base(), voice });
    apps.push(app);
    return app;
  };

  beforeAll(async () => {
    auth = await createTestAuth();
  });
  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it("annonce que la voix est désactivée sans clé, et refuse proprement (503)", async () => {
    const app = await make(null);
    const status = await app.inject({ method: "GET", url: "/voice/status", headers: await pdg() });
    expect(status.json()).toMatchObject({ enabled: false });
    for (const [url, payload] of [
      ["/voice/transcribe", { audioBase64: AUDIO, mimeType: "audio/webm" }],
      ["/voice/speak", { text: "Bonjour" }],
    ] as const) {
      const response = await app.inject({ method: "POST", url, headers: await pdg(), payload });
      expect(response.statusCode).toBe(503);
      expect(response.json().error).toBe("dependency_unavailable");
      expect(response.json().message).toContain("ELEVENLABS_API_KEY");
    }
  });

  it("transcrit un message vocal (français par défaut) et lit un texte en MP3", async () => {
    const app = await make(fake);
    expect(
      (await app.inject({ method: "GET", url: "/voice/status", headers: await pdg() })).json(),
    ).toMatchObject({ enabled: true, maxAudioBytes: 10 * 1024 * 1024, maxSpeechChars: 5000 });

    const transcription = await app.inject({
      method: "POST",
      url: "/voice/transcribe",
      headers: await pdg(),
      payload: { audioBase64: AUDIO, mimeType: "audio/webm;codecs=opus" },
    });
    expect(transcription.statusCode).toBe(200);
    expect(transcription.json()).toEqual({ text: "Bonjour directeur", language: "fr" });
    expect(calls).toContainEqual({
      transcribe: { bytes: 15, mime: "audio/webm;codecs=opus", options: { language: "fr" } },
    });

    const speech = await app.inject({
      method: "POST",
      url: "/voice/speak",
      headers: await pdg(),
      payload: { text: "Voici le rapport." },
    });
    expect(speech.statusCode).toBe(200);
    expect(speech.headers["content-type"]).toBe("audio/mpeg");
    expect(speech.rawPayload).toEqual(Buffer.from([1, 2, 3]));
    expect(calls).toContainEqual({
      synthesize: {
        text: "Voici le rapport.",
        options: { voiceId: "21m00Tcm4TlvDq8ikWAM" },
      },
    });
  });

  it("valide les entrées et applique les permissions", async () => {
    const app = await make(fake);
    const post = async (
      url: string,
      payload: Record<string, unknown>,
      headers?: Record<string, string>,
    ) => app.inject({ method: "POST", url, headers: headers ?? (await pdg()), payload });

    expect(
      (await post("/voice/transcribe", { audioBase64: AUDIO, mimeType: "text/plain" })).statusCode,
    ).toBe(400);
    expect(
      (await post("/voice/transcribe", { audioBase64: "", mimeType: "audio/webm" })).statusCode,
    ).toBe(400);
    expect((await post("/voice/speak", { text: "   " })).statusCode).toBe(400);
    expect((await post("/voice/speak", { text: "x".repeat(5001) })).statusCode).toBe(400);
    expect((await post("/voice/speak", { text: "ok", voiceId: "../x" })).statusCode).toBe(400);
    const tooBig = Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64");
    expect(
      (await post("/voice/transcribe", { audioBase64: tooBig, mimeType: "audio/webm" })).statusCode,
    ).toBe(413);

    // Observateur : lecture seule, pas d'envoi ni de synthèse.
    expect((await post("/voice/speak", { text: "ok" }, await observer())).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/voice/status" })).statusCode).toBe(401);
  });

  it("traduit les échecs du service sans exposer de détail technique", async () => {
    const failing = (failure: ConstructorParameters<typeof VoiceError>[0]): VoiceService => ({
      transcribe: async () => {
        throw new VoiceError(failure, "détail interne sk-secret", 500);
      },
      synthesize: async () => {
        throw new VoiceError(failure, "détail interne sk-secret", 500);
      },
    });
    const expected = {
      invalid_key: 503,
      quota: 429,
      rejected: 400,
      unavailable: 503,
    } as const;
    for (const [failure, status] of Object.entries(expected)) {
      const app = await make(failing(failure as keyof typeof expected));
      const response = await app.inject({
        method: "POST",
        url: "/voice/speak",
        headers: await pdg(),
        payload: { text: "Bonjour" },
      });
      expect(response.statusCode, failure).toBe(status);
      expect(response.body).not.toContain("sk-secret");
    }
  });

  it("construit le service ElevenLabs depuis la clé de l'environnement", async () => {
    const seen: { url: string; key: string | null }[] = [];
    const client = createElevenLabsClient({
      apiKey: "k".repeat(24),
      voiceId: "21m00Tcm4TlvDq8ikWAM",
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        seen.push({
          url: String(url),
          key: new Headers(init?.headers).get("xi-api-key"),
        });
        return new Response(new Uint8Array([9]), { status: 200 });
      }) as typeof fetch,
    });
    const speech = await client.synthesize("Bonjour");
    expect(speech.audio).toEqual(new Uint8Array([9]));
    expect(seen[0]?.url).toContain("/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM");
    expect(seen[0]?.key).toBe("k".repeat(24));
  });
});
