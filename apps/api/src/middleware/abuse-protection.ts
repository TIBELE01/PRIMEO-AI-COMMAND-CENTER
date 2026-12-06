import { createHash } from "node:crypto";
import { AppError, toErrorResponse } from "@primeo/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";

// ---------------------------------------------------------------------------------------------
// Limiteur à fenêtre glissante (en mémoire, par instance de l'API)
// ---------------------------------------------------------------------------------------------
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly maxKeys = 20_000) {}

  /** Enregistre un appel ; refuse au-delà de `limit` appels dans la fenêtre. */
  hit(
    key: string,
    limit: number,
    windowMs: number,
    now: number,
  ): { allowed: boolean; retryAfterMs: number; count: number } {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= limit) {
      this.hits.set(key, recent);
      return {
        allowed: false,
        retryAfterMs: Math.max(1, recent[0]! + windowMs - now),
        count: recent.length,
      };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > this.maxKeys) this.purge(now - windowMs);
    return { allowed: true, retryAfterMs: 0, count: recent.length };
  }

  /** Nombre d'événements encore dans la fenêtre (sans en ajouter). */
  count(key: string, windowMs: number, now: number): number {
    return (this.hits.get(key) ?? []).filter((t) => t > now - windowMs).length;
  }

  private purge(before: number): void {
    for (const [key, times] of this.hits) {
      if (times.every((t) => t <= before)) this.hits.delete(key);
    }
    // Garde-fou mémoire : si tout est encore récent, on repart de zéro plutôt que de grossir sans fin.
    if (this.hits.size > this.maxKeys) this.hits.clear();
  }
}

export interface AbuseOptions {
  /** Appels par minute et par adresse, toutes routes. */
  generalPerMinute: number;
  /** Appels par minute et par adresse pour les actions sensibles (écritures de sécurité). */
  sensitivePerMinute: number;
  /** Appels par minute et par utilisateur connecté pour les actions sensibles. */
  userSensitivePerMinute: number;
  /** Échecs d'authentification/droits tolérés par adresse sur 5 minutes. */
  authFailuresPer5Min: number;
  /** Dépassements de limite tolérés sur 10 minutes avant blocage. */
  violationsBeforeBlock: number;
  blockMs: number;
}

export const DEFAULT_ABUSE_OPTIONS: AbuseOptions = {
  generalPerMinute: 300,
  sensitivePerMinute: 40,
  userSensitivePerMinute: 60,
  authFailuresPer5Min: 25,
  violationsBeforeBlock: 5,
  blockMs: 15 * 60_000,
};

export interface SecurityEvent {
  action: "security.rate_limited" | "security.abuse_blocked";
  /** Empreinte de l'adresse : jamais l'adresse elle-même. */
  client: string;
  route: string;
  method: string;
  detail: string;
}

/** Routes d'écriture à fort enjeu : limitées plus strictement. */
const SENSITIVE: Array<{ method: string; pattern: RegExp }> = [
  { method: "*", pattern: /^\/(?:kill-switch|secrets|quotas|output-rules)(?:\/|$)/ },
  { method: "POST", pattern: /^\/approvals\/[^/]+\/decision$/ },
  { method: "*", pattern: /^\/(?:auth|access|users|invitations|settings)(?:\/|$)/ },
  { method: "POST", pattern: /^\/audit\/(?:export|verify)/ },
];

export function isSensitiveRoute(method: string, path: string): boolean {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    // Lectures sensibles : ne comptent que pour les secrets.
    return /^\/secrets(?:\/|$)/.test(path);
  }
  return SENSITIVE.some((s) => (s.method === "*" || s.method === method) && s.pattern.test(path));
}

export function hashClient(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 12);
}

/**
 * Protection contre les abus : limite par adresse, limite plus stricte sur les actions sensibles,
 * limite par utilisateur, blocage temporaire des adresses qui insistent ou qui échouent à s'authentifier.
 * Compteurs en mémoire, par instance : voir docs/security.md pour les limites de ce choix.
 */
export function registerAbuseProtection(
  app: FastifyInstance,
  options: {
    limits?: Partial<AbuseOptions>;
    now?: () => number;
    onEvent?: (event: SecurityEvent) => void;
  } = {},
): { limiter: SlidingWindowLimiter } {
  const config: AbuseOptions = { ...DEFAULT_ABUSE_OPTIONS, ...options.limits };
  const now = options.now ?? Date.now;
  const limiter = new SlidingWindowLimiter();
  const blockedUntil = new Map<string, number>();
  // Un événement de sécurité par adresse et par type toutes les 5 minutes : pas d'inondation du journal.
  const lastEvent = new Map<string, number>();

  const emit = (event: SecurityEvent) => {
    const key = `${event.client}:${event.action}`;
    const t = now();
    if (t - (lastEvent.get(key) ?? 0) < 5 * 60_000) return;
    lastEvent.set(key, t);
    if (lastEvent.size > 5000) lastEvent.clear();
    options.onEvent?.(event);
  };

  const refuse = (
    request: FastifyRequest,
    reply: {
      header(name: string, value: string): unknown;
      status(code: number): { send(body: unknown): unknown };
    },
    retryAfterMs: number,
    message: string,
  ) => {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    void reply.header("retry-after", String(seconds));
    return reply
      .status(429)
      .send(
        toErrorResponse(
          new AppError("rate_limited", message, { userMessage: message }),
          request.id,
        ),
      );
  };

  const violation = (request: FastifyRequest, ip: string, t: number, detail: string) => {
    emit({
      action: "security.rate_limited",
      client: hashClient(ip),
      route: request.routeOptions?.url ?? request.url.split("?")[0] ?? "",
      method: request.method,
      detail,
    });
    const { count } = limiter.hit(`v:${ip}`, Number.MAX_SAFE_INTEGER, 10 * 60_000, t);
    if (count >= config.violationsBeforeBlock) block(request, ip, t, "dépassements répétés");
  };

  const block = (request: FastifyRequest, ip: string, t: number, why: string) => {
    blockedUntil.set(ip, t + config.blockMs);
    if (blockedUntil.size > 5000) {
      for (const [key, until] of blockedUntil) if (until <= t) blockedUntil.delete(key);
    }
    emit({
      action: "security.abuse_blocked",
      client: hashClient(ip),
      route: request.routeOptions?.url ?? request.url.split("?")[0] ?? "",
      method: request.method,
      detail: `Adresse bloquée ${Math.round(config.blockMs / 60000)} min : ${why}.`,
    });
  };

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0] ?? "";
    if (path === "/health" || path.startsWith("/health/") || request.method === "OPTIONS") return;
    const ip = request.ip;
    const t = now();

    const until = blockedUntil.get(ip);
    if (until !== undefined) {
      if (until > t) {
        return refuse(
          request,
          reply,
          until - t,
          "Trop de requêtes : accès suspendu temporairement. Réessayez plus tard.",
        );
      }
      blockedUntil.delete(ip);
    }

    const general = limiter.hit(`g:${ip}`, config.generalPerMinute, 60_000, t);
    if (!general.allowed) {
      violation(request, ip, t, "limite générale");
      return refuse(
        request,
        reply,
        general.retryAfterMs,
        "Trop de requêtes. Réessayez dans un instant.",
      );
    }
    if (isSensitiveRoute(request.method, path)) {
      const sensitive = limiter.hit(`s:${ip}`, config.sensitivePerMinute, 60_000, t);
      if (!sensitive.allowed) {
        violation(request, ip, t, "limite des actions sensibles");
        return refuse(
          request,
          reply,
          sensitive.retryAfterMs,
          "Trop d'actions sensibles. Réessayez dans un instant.",
        );
      }
    }
  });

  // Limite par utilisateur (après authentification) sur les actions sensibles.
  app.addHook("preHandler", async (request, reply) => {
    const user = request.currentUser;
    const path = request.url.split("?")[0] ?? "";
    if (!user || !isSensitiveRoute(request.method, path)) return;
    const t = now();
    const result = limiter.hit(`u:${user.id}`, config.userSensitivePerMinute, 60_000, t);
    if (!result.allowed) {
      violation(request, request.ip, t, "limite par utilisateur");
      return refuse(
        request,
        reply,
        result.retryAfterMs,
        "Trop d'actions sensibles. Réessayez dans un instant.",
      );
    }
  });

  // Échecs d'authentification ou de droits répétés : tentative d'intrusion probable.
  app.addHook("onResponse", async (request, reply) => {
    if (reply.statusCode !== 401 && reply.statusCode !== 403) return;
    const ip = request.ip;
    const t = now();
    const { count } = limiter.hit(`f:${ip}`, Number.MAX_SAFE_INTEGER, 5 * 60_000, t);
    if (count >= config.authFailuresPer5Min && !blockedUntil.has(ip)) {
      block(request, ip, t, "échecs d'authentification répétés");
    }
  });

  return { limiter };
}
