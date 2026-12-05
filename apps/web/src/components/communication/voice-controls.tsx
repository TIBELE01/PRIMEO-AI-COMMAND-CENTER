"use client";

import { plainTextForSpeech } from "@primeo/shared";
import { Button } from "@primeo/ui";
import { useEffect, useRef, useState } from "react";

/** Un enregistrement en cours : `stop` rend l'audio, `cancel` l'abandonne. */
export interface ActiveRecording {
  stop: () => Promise<Blob>;
  cancel: () => void;
}
export type StartRecording = () => Promise<ActiveRecording>;
export type Transcribe = (audio: Blob) => Promise<string>;
export type SpeakText = (text: string) => Promise<Blob>;
/** Lit un audio ; la promesse se termine à la fin de la lecture. `stop` l'interrompt. */
export type PlayAudio = (audio: Blob) => { done: Promise<void>; stop: () => void };

async function apiError(response: Response, fallback: string): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
  return new Error(typeof body?.message === "string" ? body.message : fallback);
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** Enregistrement du micro via MediaRecorder (demande l'autorisation du navigateur). */
export const startMicrophone: StartRecording = async () => {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Ce navigateur ne permet pas l'enregistrement audio.");
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error("Accès au micro refusé. Autorisez le micro dans votre navigateur.");
  }
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const release = () => stream.getTracks().forEach((track) => track.stop());
  recorder.start();
  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          release();
          resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = release;
      if (recorder.state !== "inactive") recorder.stop();
      else release();
    },
  };
};

export const transcribeAudio: Transcribe = async (audio) => {
  const response = await fetch("/api/voice/transcribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      audioBase64: toBase64(new Uint8Array(await audio.arrayBuffer())),
      mimeType: audio.type || "audio/webm",
      language: "fr",
    }),
  });
  if (!response.ok) throw await apiError(response, "La transcription a échoué.");
  const body = (await response.json()) as { text: string };
  return body.text;
};

export const speakText: SpeakText = async (text) => {
  const response = await fetch("/api/voice/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw await apiError(response, "La lecture à voix haute a échoué.");
  return response.blob();
};

export const playAudio: PlayAudio = (audio) => {
  const url = URL.createObjectURL(audio);
  const element = new Audio(url);
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve, reject) => {
    finish = resolve;
    element.onended = () => resolve();
    element.onerror = () => reject(new Error("Lecture audio impossible."));
  }).finally(() => URL.revokeObjectURL(url));
  void element.play().catch(() => finish());
  return {
    done,
    stop: () => {
      element.pause();
      finish();
    },
  };
};

type MicState = "idle" | "recording" | "transcribing";

/**
 * Message vocal : enregistrer, terminer, le texte transcrit est remis à la saisie (à relire) ;
 * avec « Envoyer directement », il part tout de suite comme message.
 */
export function VoiceInput({
  disabled,
  onTranscript,
  record = startMicrophone,
  transcribe = transcribeAudio,
}: {
  disabled: boolean;
  onTranscript: (text: string, options: { send: boolean }) => void;
  record?: StartRecording;
  transcribe?: Transcribe;
}) {
  const [state, setState] = useState<MicState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [autoSend, setAutoSend] = useState(false);
  const active = useRef<ActiveRecording | null>(null);

  useEffect(() => () => active.current?.cancel(), []);

  async function start() {
    setError(null);
    try {
      active.current = await record();
      setState("recording");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Enregistrement impossible.");
    }
  }

  async function finish() {
    const recording = active.current;
    if (!recording) return;
    active.current = null;
    setState("transcribing");
    try {
      const text = (await transcribe(await recording.stop())).trim();
      if (text) onTranscript(text, { send: autoSend });
      else setError("Aucune parole détectée. Réessayez en vous rapprochant du micro.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "La transcription a échoué.");
    } finally {
      setState("idle");
    }
  }

  function cancel() {
    active.current?.cancel();
    active.current = null;
    setState("idle");
  }

  return (
    <div className="flex flex-col gap-1" data-testid="voice-input">
      <div className="flex flex-wrap items-center gap-2">
        {state === "recording" ? (
          <>
            <Button type="button" size="sm" variant="secondary" onClick={finish}>
              ⏹ Terminer l’enregistrement
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={cancel}>
              Annuler
            </Button>
            <span role="status" className="text-xs text-danger">
              ● Enregistrement en cours…
            </span>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Dicter un message vocal"
            disabled={disabled || state === "transcribing"}
            onClick={start}
          >
            🎤 Message vocal
          </Button>
        )}
        {state === "transcribing" ? (
          <span role="status" className="text-xs text-muted">
            Transcription en cours…
          </span>
        ) : null}
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <input
            type="checkbox"
            checked={autoSend}
            onChange={(event) => setAutoSend(event.target.checked)}
          />
          Envoyer directement après la transcription
        </label>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type SpeakState = "idle" | "loading" | "playing";

/** « Écouter » : lit à voix haute la réponse d'un directeur (mise en forme Markdown retirée). */
export function SpeakButton({
  text,
  speak = speakText,
  play = playAudio,
}: {
  text: string;
  speak?: SpeakText;
  play?: PlayAudio;
}) {
  const [state, setState] = useState<SpeakState>("idle");
  const [error, setError] = useState<string | null>(null);
  const player = useRef<{ stop: () => void } | null>(null);

  useEffect(() => () => player.current?.stop(), []);

  async function toggle() {
    if (state === "playing") {
      player.current?.stop();
      return;
    }
    const spoken = plainTextForSpeech(text).slice(0, 5000);
    if (!spoken) return;
    setError(null);
    setState("loading");
    try {
      const audio = await speak(spoken);
      const playback = play(audio);
      player.current = playback;
      setState("playing");
      await playback.done;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Lecture impossible.");
    } finally {
      player.current = null;
      setState("idle");
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={state === "loading"}
        aria-label={state === "playing" ? "Arrêter la lecture" : "Écouter la réponse"}
        onClick={toggle}
      >
        {state === "loading" ? "Préparation…" : state === "playing" ? "⏹ Arrêter" : "🔊 Écouter"}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </>
  );
}
