import type { FastifyReply } from "fastify";

export interface SseStream {
  /** Envoie un événement (`data: <json>`). Sans effet si le client est parti. */
  send(event: unknown): void;
  /** Termine le flux. */
  end(): void;
  /** Annulé quand le client se déconnecte : à transmettre au moteur pour arrêter les appels au modèle. */
  signal: AbortSignal;
}

/**
 * Ouvre un flux Server-Sent Events sur la réponse. La réponse est « détournée » : Fastify n'écrit
 * plus rien après coup, les en-têtes déjà posés (CORS, sécurité) sont conservés. Les erreurs doivent
 * donc être envoyées comme des événements, jamais levées après l'ouverture du flux.
 */
export function openSse(reply: FastifyReply, timeoutMs: number): SseStream {
  reply.hijack();
  const raw = reply.raw;
  // Les en-têtes déjà posés (CORS, sécurité) sont conservés ; les valeurs `undefined` sont écartées.
  const inherited = Object.fromEntries(
    Object.entries(reply.getHeaders()).filter(([, value]) => value !== undefined),
  ) as Record<string, string | number | string[]>;
  raw.writeHead(200, {
    ...inherited,
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  raw.write(": ouvert\n\n");

  const controller = new AbortController();
  const stop = () => controller.abort();
  // Sur la réponse (pas la requête, dont « close » survient dès le corps lu) : déconnexion du client.
  raw.on("close", () => {
    if (!raw.writableFinished) stop();
  });
  const timer = setTimeout(stop, timeoutMs);
  const heartbeat = setInterval(() => {
    if (!raw.writableEnded) raw.write(": ping\n\n");
  }, 15_000);

  return {
    send(event) {
      if (!raw.writableEnded && !raw.destroyed) raw.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    end() {
      clearTimeout(timer);
      clearInterval(heartbeat);
      if (!raw.writableEnded) raw.end();
    },
    signal: controller.signal,
  };
}
