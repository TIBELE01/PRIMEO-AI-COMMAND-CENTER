import { redactSecrets } from "@primeo/security/secrets";
import {
  describeThrown,
  fingerprintError,
  normalizeError,
  type ErrorSeverity,
  type ErrorSource,
} from "@primeo/shared";

/** Événement d'erreur prêt à être stocké : déjà purgé des secrets et borné en taille. */
export interface ErrorEvent {
  fingerprint: string;
  source: ErrorSource;
  severity: ErrorSeverity;
  name: string;
  message: string;
  stack?: string;
  code?: string;
  requestId?: string;
  userId?: string;
  route?: string;
  /** Nombre d'occurrences regroupées (celle-ci + celles supprimées par la déduplication). */
  occurrences: number;
  context: Record<string, unknown>;
  occurredAt: string;
}

/** Destination d'un événement : journal, base de données, notification… */
export interface ErrorSink {
  readonly name: string;
  handle(event: ErrorEvent): Promise<void> | void;
}

export interface ErrorContext {
  severity?: ErrorSeverity;
  requestId?: string;
  userId?: string;
  route?: string;
  context?: Record<string, unknown>;
}

export type ReportOutcome = "reported" | "deduplicated" | "rate_limited";

export interface ErrorReporterOptions {
  source: ErrorSource;
  sinks: ErrorSink[];
  /** Une même erreur n'est transmise qu'une fois par fenêtre (défaut : 60 s). */
  dedupeWindowMs?: number;
  /** Plafond d'événements transmis par minute, toutes erreurs confondues (défaut : 60). */
  maxPerMinute?: number;
  /** Appelé quand un puits échoue : le rapporteur ne doit jamais lever. */
  onSinkFailure?: (sink: string, error: unknown) => void;
  now?: () => number;
}

const MAX_MESSAGE = 2000;
const MAX_STACK = 8000;
const MAX_CONTEXT = 4000;
const MAX_TRACKED_FINGERPRINTS = 500;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function sanitizeContext(context: Record<string, unknown>): Record<string, unknown> {
  let json: string;
  try {
    json = JSON.stringify(context, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value instanceof Error ? value.message : value,
    );
  } catch {
    return { unserializable: true };
  }
  const safe = redactSecrets(json ?? "{}");
  if (safe.length > MAX_CONTEXT) return { truncated: true };
  try {
    return JSON.parse(safe) as Record<string, unknown>;
  } catch {
    return { truncated: true };
  }
}

/**
 * Point central de rapport d'erreurs. Garanties :
 *  - ne lève jamais (un puits en panne ne masque pas l'erreur d'origine) ;
 *  - purge les secrets et borne la taille de tout ce qui est stocké ;
 *  - regroupe les répétitions et plafonne le débit pour ne pas saturer la base en cas de boucle d'erreurs.
 */
export class ErrorReporter {
  private readonly lastSent = new Map<string, { at: number; suppressed: number }>();
  private readonly pending = new Set<Promise<unknown>>();
  private windowStart = 0;
  private sentInWindow = 0;
  private readonly now: () => number;

  constructor(private readonly options: ErrorReporterOptions) {
    this.now = options.now ?? Date.now;
  }

  report(error: unknown, context: ErrorContext = {}): ReportOutcome {
    const nowMs = this.now();
    const app = normalizeError(error);
    const original = app.cause instanceof Error ? app.cause : app;
    const name = original.name || "Error";
    const message = clip(redactSecrets(app.message || describeThrown(error)), MAX_MESSAGE);
    const stack = original.stack ? clip(redactSecrets(original.stack), MAX_STACK) : undefined;
    const fingerprint = fingerprintError(name, message, stack);

    const dedupeWindow = this.options.dedupeWindowMs ?? 60_000;
    const previous = this.lastSent.get(fingerprint);
    if (previous && nowMs - previous.at < dedupeWindow) {
      previous.suppressed += 1;
      return "deduplicated";
    }

    if (nowMs - this.windowStart >= 60_000) {
      this.windowStart = nowMs;
      this.sentInWindow = 0;
    }
    if (this.sentInWindow >= (this.options.maxPerMinute ?? 60)) {
      return "rate_limited";
    }
    this.sentInWindow += 1;

    const occurrences = 1 + (previous?.suppressed ?? 0);
    this.lastSent.delete(fingerprint);
    this.lastSent.set(fingerprint, { at: nowMs, suppressed: 0 });
    if (this.lastSent.size > MAX_TRACKED_FINGERPRINTS) {
      const oldest = this.lastSent.keys().next().value;
      if (oldest !== undefined) this.lastSent.delete(oldest);
    }

    const event: ErrorEvent = {
      fingerprint,
      source: this.options.source,
      severity: context.severity ?? "error",
      name: clip(name, 200),
      message,
      ...(stack ? { stack } : {}),
      code: app.code,
      ...(context.requestId ? { requestId: clip(context.requestId, 100) } : {}),
      ...(context.userId ? { userId: context.userId } : {}),
      ...(context.route ? { route: clip(context.route, 300) } : {}),
      occurrences,
      context: sanitizeContext({ ...app.context, ...context.context }),
      occurredAt: new Date(nowMs).toISOString(),
    };

    for (const sink of this.options.sinks) {
      this.track(this.deliver(sink, event));
    }
    return "reported";
  }

  /** Attend la fin des envois en cours (avant l'arrêt du processus). */
  async flush(timeoutMs = 3000): Promise<void> {
    if (this.pending.size === 0) return;
    await Promise.race([
      Promise.allSettled([...this.pending]),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs).unref?.()),
    ]);
  }

  private async deliver(sink: ErrorSink, event: ErrorEvent): Promise<void> {
    try {
      await sink.handle(event);
    } catch (failure) {
      try {
        this.options.onSinkFailure?.(sink.name, failure);
      } catch {
        // Dernier recours : rien ne doit remonter d'un échec de rapport.
      }
    }
  }

  private track(promise: Promise<void>): void {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise));
  }
}
