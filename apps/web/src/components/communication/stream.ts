import { streamEventSchema, type StreamEvent } from "@primeo/shared";

/** Échec avant ouverture du flux (droits, session, validation) : message affichable tel quel. */
export class StreamRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "StreamRequestError";
    this.status = status;
  }
}

/**
 * Découpe un flux SSE en événements. Les fragments arrivent par morceaux quelconques : le reste
 * incomplet est rendu pour être complété par le morceau suivant. Les blocs invalides sont ignorés.
 */
export function parseSseChunk(
  buffer: string,
  chunk: string,
): { events: StreamEvent[]; rest: string } {
  const text = buffer + chunk;
  const blocks = text.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: StreamEvent[] = [];
  for (const block of blocks) {
    const line = block.split("\n").find((candidate) => candidate.startsWith("data: "));
    if (!line) continue;
    try {
      const parsed = streamEventSchema.safeParse(JSON.parse(line.slice(6)));
      if (parsed.success) events.push(parsed.data);
    } catch {
      // Bloc illisible : ignoré, le flux continue.
    }
  }
  return { events, rest };
}

/**
 * Appelle une route de flux et transmet chaque événement au fil de l'eau. Rend la main à la fin du
 * flux (événement `done` ou fermeture). `signal` permet d'interrompre (bouton « Arrêter »).
 */
export async function streamRequest(
  path: string,
  body: unknown,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`/api/stream/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted) return;
    throw new StreamRequestError(
      0,
      error instanceof Error && error.name === "AbortError"
        ? "Envoi interrompu."
        : "Le service est momentanément injoignable. Réessayez dans un instant.",
    );
  }
  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new StreamRequestError(
      response.status,
      payload?.message ?? "Une erreur inattendue est survenue. Réessayez dans un instant.",
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const parsed = parseSseChunk(buffer, decoder.decode(value, { stream: true }));
      buffer = parsed.rest;
      for (const event of parsed.events) onEvent(event);
    }
  } catch (error) {
    if (!signal?.aborted) {
      throw new StreamRequestError(
        0,
        error instanceof Error ? "La connexion a été interrompue." : "Flux interrompu.",
      );
    }
  }
}
