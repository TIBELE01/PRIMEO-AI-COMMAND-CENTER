import { z } from "zod";

/** Durée et taille maximales d'un message vocal envoyé pour transcription (10 Mo d'audio). */
export const MAX_VOICE_AUDIO_BYTES = 10 * 1024 * 1024;
/** Longueur maximale d'un texte lu à voix haute (limite de coût et de latence). */
export const MAX_SPEECH_CHARS = 5000;

export const voiceStatusSchema = z.object({
  /** `false` tant que la clé ElevenLabs n'est pas configurée sur le serveur. */
  enabled: z.boolean(),
  maxAudioBytes: z.number().int(),
  maxSpeechChars: z.number().int(),
});
export type VoiceStatus = z.infer<typeof voiceStatusSchema>;

export const transcribeInputSchema = z.object({
  /** Enregistrement encodé en base64 (sans préfixe `data:`). */
  audioBase64: z.string().min(1),
  mimeType: z.string().regex(/^audio\/[a-z0-9.+-]+(;.*)?$/i, "doit être un type audio."),
  language: z
    .string()
    .regex(/^[a-z]{2,3}$/, "doit être un code de langue ISO (ex. fr).")
    .optional(),
});
export type TranscribeInput = z.infer<typeof transcribeInputSchema>;

export const transcriptionSchema = z.object({
  text: z.string(),
  language: z.string().nullable(),
});
export type VoiceTranscription = z.infer<typeof transcriptionSchema>;

export const speakInputSchema = z.object({
  text: z.string().trim().min(1).max(MAX_SPEECH_CHARS),
  voiceId: z
    .string()
    .regex(/^[A-Za-z0-9]{10,40}$/, "doit être un identifiant de voix ElevenLabs.")
    .optional(),
});
export type SpeakInput = z.infer<typeof speakInputSchema>;

/** Texte lisible à voix haute : retire la mise en forme Markdown, les liens et les code blocks. */
export function plainTextForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
