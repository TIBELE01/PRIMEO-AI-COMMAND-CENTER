import { VoiceError, type VoiceService } from "@primeo/integrations/external-apis";
import {
  AppError,
  MAX_VOICE_AUDIO_BYTES,
  speakInputSchema,
  transcribeInputSchema,
  transcriptionSchema,
  voiceStatusSchema,
  MAX_SPEECH_CHARS,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

/** Documentation seulement : la réponse est un flux binaire `audio/mpeg`. */
const audioStream = z.string().describe("Audio MP3 (`audio/mpeg`) de la lecture à voix haute.");

/** `null` quand la clé ElevenLabs n'est pas configurée : la voix est alors désactivée. */
export type VoiceServiceProvider = VoiceService | null;

/** Résolution dynamique (coffre chiffré) : aucune clé n'est figée au démarrage ni stockée en clair. */
export type VoiceResolver = () => Promise<VoiceService | null>;

/** Un enregistrement de 10 Mo en base64 pèse ~13,4 Mo : marge pour le JSON. */
const BODY_LIMIT = Math.ceil((MAX_VOICE_AUDIO_BYTES * 4) / 3) + 4096;

function toAppError(error: unknown): unknown {
  if (!(error instanceof VoiceError)) return error;
  switch (error.failure) {
    case "invalid_key":
      return new AppError("dependency_unavailable", error.message, {
        userMessage:
          "Le service vocal refuse la clé ElevenLabs configurée. Vérifiez-la dans la configuration du serveur.",
      });
    case "quota":
      return new AppError("rate_limited", error.message, {
        userMessage: "Le quota du service vocal est atteint. Réessayez plus tard.",
      });
    case "rejected":
      return new AppError("validation_error", error.message, {
        userMessage: "Le service vocal n'a pas pu traiter cet audio ou ce texte.",
      });
    default:
      return new AppError("dependency_unavailable", error.message, {
        userMessage: "Le service vocal est momentanément indisponible.",
      });
  }
}

/** Voix : transcription des messages vocaux du PDG et lecture à voix haute des réponses (ElevenLabs). */
export const registerVoiceRoutes: ApiModule<{
  voice: VoiceServiceProvider;
  resolveVoice?: VoiceResolver;
  defaultVoiceId: string;
}> = (app, { requireUser, requirePermission }, { voice, resolveVoice, defaultVoiceId }) => {
  const security = [{ bearerAuth: [] }];
  const tags = ["Voix"];
  const activeVoice = async (): Promise<VoiceService | null> =>
    resolveVoice ? resolveVoice() : voice;
  const service = async (): Promise<VoiceService> => {
    const resolved = await activeVoice();
    if (!resolved) {
      throw new AppError("dependency_unavailable", "ElevenLabs n'est pas configuré.", {
        userMessage:
          "La voix n'est pas activée : enregistrez la clé API ElevenLabs dans Paramètres → Voix & Studio (coffre chiffré).",
      });
    }
    return resolved;
  };

  app.get(
    "/voice/status",
    {
      onRequest: [requireUser, requirePermission("agents.read")],
      schema: {
        tags,
        summary: "État de l'intégration vocale",
        description:
          "Indique si la voix est disponible (clé ElevenLabs configurée) et ses limites.",
        security,
        response: { 200: voiceStatusSchema, ...privateErrorResponses() },
      },
    },
    async () => ({
      enabled: (await activeVoice()) !== null,
      maxAudioBytes: MAX_VOICE_AUDIO_BYTES,
      maxSpeechChars: MAX_SPEECH_CHARS,
    }),
  );

  app.post(
    "/voice/transcribe",
    {
      onRequest: [requireUser, requirePermission("agents.invoke")],
      bodyLimit: BODY_LIMIT,
      schema: {
        tags,
        summary: "Transcrire un message vocal",
        description:
          "Reçoit un enregistrement (base64, 10 Mo maximum) et renvoie son texte, à relire puis envoyer comme message. 503 si la clé ElevenLabs n'est pas configurée dans le coffre sécurisé.",
        security,
        body: transcribeInputSchema,
        response: { 200: transcriptionSchema, ...privateErrorResponses(400, 413, 503) },
      },
    },
    async (request) => {
      const voiceService = await service();
      const data = Buffer.from(request.body.audioBase64, "base64");
      if (data.byteLength === 0) {
        throw new AppError("validation_error", "Audio vide.", {
          userMessage: "L'enregistrement est vide.",
        });
      }
      if (data.byteLength > MAX_VOICE_AUDIO_BYTES) {
        throw new AppError("payload_too_large", "Audio trop volumineux.", {
          userMessage: "L'enregistrement dépasse 10 Mo.",
        });
      }
      try {
        return await voiceService.transcribe(
          { data: new Uint8Array(data), mimeType: request.body.mimeType },
          { language: request.body.language ?? "fr" },
        );
      } catch (error) {
        throw toAppError(error);
      }
    },
  );

  app.post(
    "/voice/speak",
    {
      onRequest: [requireUser, requirePermission("agents.invoke")],
      schema: {
        tags,
        summary: "Lire un texte à voix haute",
        description:
          "Synthèse vocale (MP3) du texte d'une réponse de directeur, 5 000 caractères maximum. 503 si la voix n'est pas configurée.",
        security,
        body: speakInputSchema,
        response: { 200: audioStream, ...privateErrorResponses(400, 503) },
      },
    },
    async (request, reply) => {
      const voiceService = await service();
      try {
        const speech = await voiceService.synthesize(request.body.text, {
          voiceId: request.body.voiceId ?? defaultVoiceId,
        });
        return reply
          .header("Content-Type", speech.mimeType)
          .header("Cache-Control", "private, no-store")
          .send(Buffer.from(speech.audio) as never);
      } catch (error) {
        throw toAppError(error);
      }
    },
  );
};
