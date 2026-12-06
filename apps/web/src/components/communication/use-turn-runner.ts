"use client";

import { useCallback, useRef, useState } from "react";
import { initialLiveState, reduceStream, type LiveState } from "./live-state";
import { StreamRequestError, streamRequest } from "./stream";

export type Streamer = typeof streamRequest;

/**
 * Lance un tour (conversation directe, salle, synthèse…) et expose son état en direct. À la fin du
 * flux — normale, en erreur ou interrompue — `onSettled` reçoit l'état final : l'appelant recharge
 * alors la conversation enregistrée et l'état en direct est effacé.
 */
export function useTurnRunner(streamer: Streamer = streamRequest) {
  const [live, setLive] = useState<LiveState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);

  const run = useCallback(
    async (path: string, body: unknown, onSettled?: (state: LiveState) => Promise<void> | void) => {
      if (running.current) return;
      running.current = true;
      const abort = new AbortController();
      controller.current = abort;
      let state = initialLiveState();
      setLive(state);
      setBusy(true);
      setError(null);
      try {
        await streamer(
          path,
          body,
          (event) => {
            state = reduceStream(state, event);
            setLive(state);
          },
          abort.signal,
        );
      } catch (caught) {
        setError(
          caught instanceof StreamRequestError ? caught.message : "Le flux a été interrompu.",
        );
      } finally {
        // Une erreur propre à un directeur vit dans son tour, effacé avec l'état en direct : on la
        // conserve pour que l'échec (clé API manquante, quota…) reste visible au lieu de disparaître.
        const turnError = Object.values(state.turns).find((turn) => turn.status === "error")?.error;
        const message = state.error ?? turnError ?? null;
        if (message) setError(message);
        try {
          await onSettled?.(state);
        } finally {
          running.current = false;
          controller.current = null;
          setBusy(false);
          setLive(null);
        }
      }
    },
    [streamer],
  );

  const stop = useCallback(() => controller.current?.abort(), []);
  return { live, busy, error, setError, run, stop };
}
