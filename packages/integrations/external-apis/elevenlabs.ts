/**
 * Client ElevenLabs : transcription d'un message vocal (speech-to-text) et synthèse vocale
 * (text-to-speech). Aucune dépendance : `fetch` natif, injectable pour les tests.
 * La clé API ne quitte jamais le serveur (en-tête `xi-api-key`) et n'apparaît dans aucun message d'erreur.
 */

export type VoiceFailure =
  /** Clé refusée (401/403). */
  | "invalid_key"
  /** Quota ou limite de débit atteints (402/429). */
  | "quota"
  /** Audio ou texte refusé par le service (400/413/415/422). */
  | "rejected"
  /** Service injoignable, en erreur (5xx) ou trop lent. */
  | "unavailable";

export class VoiceError extends Error {
  readonly failure: VoiceFailure;
  readonly status: number | null;
  constructor(failure: VoiceFailure, message: string, status: number | null = null) {
    super(message);
    this.name = "VoiceError";
    this.failure = failure;
    this.status = status;
  }
}

export interface ElevenLabsConfig {
  apiKey: string;
  /** Voix utilisée par défaut pour la synthèse. */
  voiceId: string;
  baseUrl?: string;
  /** Modèle de transcription. */
  sttModel?: string;
  /** Modèle de synthèse (multilingue : le français est géré nativement). */
  ttsModel?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface AudioInput {
  data: Uint8Array;
  /** Type MIME de l'enregistrement (ex. `audio/webm`, `audio/mp4`). */
  mimeType: string;
}

export interface Transcription {
  text: string;
  /** Langue détectée (code ISO) si le service la fournit. */
  language: string | null;
}

export interface SpeechOutput {
  audio: Uint8Array;
  mimeType: "audio/mpeg";
}

export interface VoiceService {
  transcribe(input: AudioInput, options?: { language?: string }): Promise<Transcription>;
  synthesize(text: string, options?: { voiceId?: string }): Promise<SpeechOutput>;
}

export const DEFAULT_STT_MODEL = "scribe_v1";
export const DEFAULT_TTS_MODEL = "eleven_multilingual_v2";
const DEFAULT_BASE_URL = "https://api.elevenlabs.io";
const VOICE_ID = /^[A-Za-z0-9]{10,40}$/;

function failureOf(status: number): VoiceFailure {
  if (status === 401 || status === 403) return "invalid_key";
  if (status === 402 || status === 429) return "quota";
  if (status >= 500) return "unavailable";
  return "rejected";
}

const FILE_EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

export function createElevenLabsClient(config: ElevenLabsConfig): VoiceService {
  const doFetch = config.fetch ?? fetch;
  const base = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
  const timeout = config.timeoutMs ?? 60_000;

  async function call(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        ...init,
        headers: { "xi-api-key": config.apiKey, ...(init.headers as Record<string, string>) },
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new VoiceError(
        "unavailable",
        error instanceof Error && error.name === "TimeoutError"
          ? "ElevenLabs n'a pas répondu à temps."
          : "ElevenLabs est injoignable.",
      );
    }
    if (!response.ok) {
      // Le corps de l'erreur peut décrire la cause (quota, format) mais jamais la clé.
      const detail = await response.text().catch(() => "");
      throw new VoiceError(
        failureOf(response.status),
        `ElevenLabs a répondu ${response.status}${detail ? ` : ${detail.slice(0, 200)}` : ""}`,
        response.status,
      );
    }
    return response;
  }

  return {
    async transcribe(input, options = {}) {
      const form = new FormData();
      const extension = FILE_EXTENSIONS[input.mimeType.split(";")[0] ?? ""] ?? "webm";
      form.set("model_id", config.sttModel ?? DEFAULT_STT_MODEL);
      if (options.language) form.set("language_code", options.language);
      form.set(
        "file",
        new Blob([input.data as Uint8Array<ArrayBuffer>], { type: input.mimeType }),
        `message.${extension}`,
      );
      const response = await call("/v1/speech-to-text", { method: "POST", body: form });
      const payload = (await response.json().catch(() => null)) as {
        text?: unknown;
        language_code?: unknown;
      } | null;
      if (!payload || typeof payload.text !== "string") {
        throw new VoiceError("unavailable", "Réponse de transcription illisible.");
      }
      return {
        text: payload.text.trim(),
        language: typeof payload.language_code === "string" ? payload.language_code : null,
      };
    },

    async synthesize(text, options = {}) {
      const voiceId = options.voiceId ?? config.voiceId;
      if (!VOICE_ID.test(voiceId)) {
        throw new VoiceError("rejected", "Identifiant de voix invalide.");
      }
      const response = await call(`/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: config.ttsModel ?? DEFAULT_TTS_MODEL }),
      });
      const audio = new Uint8Array(await response.arrayBuffer());
      if (audio.byteLength === 0) {
        throw new VoiceError("unavailable", "ElevenLabs a renvoyé un audio vide.");
      }
      return { audio, mimeType: "audio/mpeg" };
    },
  };
}
