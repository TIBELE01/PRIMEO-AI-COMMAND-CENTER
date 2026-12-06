import { AIProviderError } from "@primeo/ai-engine";
import type { Job, JobPolicy } from "@primeo/shared";
import type { JobStore } from "@primeo/integrations/supabase";
import { OrchestrationError } from "../engine/orchestrator";
import type { TraceSink } from "../engine/types";

export interface JobHandlerContext {
  job: Job;
  trace: TraceSink;
  signal: AbortSignal;
}
export type JobHandler = (context: JobHandlerContext) => Promise<Record<string, unknown>>;

export interface RunnerLogger {
  info(object: Record<string, unknown>, message: string): void;
  warn(object: Record<string, unknown>, message: string): void;
  error(object: Record<string, unknown>, message: string): void;
}

export interface RunnerOptions {
  workerId: string;
  /** Pause quand la file est vide. */
  pollMs?: number;
  /** Battement du traitement en cours et du moteur. */
  heartbeatMs?: number;
  /** Planificateur : déclenché à cette cadence par ce moteur (en plus de pg_cron). */
  tickMs?: number;
  concurrency?: number;
  /** Appelé quand un traitement échoue définitivement (plus de tentative) et que sa politique demande d'alerter. */
  onFinalFailure?: (job: Job, error: string) => Promise<void>;
  logger: RunnerLogger;
}

/** Une erreur est « relançable » si une nouvelle tentative peut réussir (réseau, surcharge) ; pas une erreur de facturation ou de configuration. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof AIProviderError) return error.retryable;
  if (error instanceof OrchestrationError) return error.retryable;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
    return true;
  const code = (error as { code?: unknown } | null)?.code;
  if (
    typeof code === "string" &&
    ["conflict", "validation_error", "forbidden", "not_found"].includes(code)
  )
    return false;
  return true;
}

const describe = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/** Journal d'un traitement : écrit dans `job_logs`, sans jamais faire échouer le traitement lui-même. */
export function createJobTrace(store: JobStore, jobId: string, logger: RunnerLogger): TraceSink {
  const write =
    (level: "info" | "warn" | "error") =>
    async (step: string, message: string, data: Record<string, unknown> = {}): Promise<void> => {
      try {
        await store.log(jobId, level, step, message, data);
      } catch (error) {
        logger.warn({ jobId, error: describe(error) }, "Journal du traitement non écrit.");
      }
    };
  return { info: write("info"), warn: write("warn"), error: write("error") };
}

/**
 * Exécuteur de la file : prend en charge les traitements un par un (FOR UPDATE SKIP LOCKED côté base),
 * bat régulièrement (heartbeat) pendant le travail, borne la durée selon la politique du type,
 * puis clôt le traitement (succès, échec, ou nouvelle tentative avec attente croissante — décidé en base).
 */
export class JobRunner {
  private stopped = false;
  private active = 0;
  private timers: NodeJS.Timeout[] = [];
  private loop: Promise<void> | null = null;
  private readonly policies = new Map<string, { at: number; policy: JobPolicy | null }>();

  constructor(
    private readonly store: JobStore,
    private readonly handlers: Partial<Record<string, JobHandler>>,
    private readonly options: RunnerOptions,
  ) {}

  start(): void {
    const { heartbeatMs = 15_000, tickMs = 30_000, workerId, logger } = this.options;
    this.stopped = false;
    const beat = (): void => {
      void this.store
        .beat(workerId, { active: this.active })
        .catch((error: unknown) =>
          logger.warn({ error: describe(error) }, "Battement du moteur non enregistré."),
        );
    };
    beat();
    this.timers.push(setInterval(beat, heartbeatMs));
    this.timers.push(
      setInterval(() => {
        void this.store.tick().then(
          (result) => {
            if (result.enqueued > 0 || result.reaped > 0)
              logger.info({ ...result }, "Planificateur : tâches déclenchées.");
          },
          (error: unknown) =>
            logger.warn({ error: describe(error) }, "Planificateur indisponible."),
        );
      }, tickMs),
    );
    this.loop = this.poll();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.timers.forEach(clearInterval);
    this.timers = [];
    await this.loop;
    while (this.active > 0) await new Promise((resolve) => setTimeout(resolve, 50));
  }

  /** Traite au plus un traitement ; renvoie faux si la file est vide. Utilisable seul (tests, ligne de commande). */
  async runOnce(): Promise<boolean> {
    const job = await this.store.claim(this.options.workerId, Object.keys(this.handlers));
    if (!job) return false;
    this.active += 1;
    try {
      await this.execute(job);
    } finally {
      this.active -= 1;
    }
    return true;
  }

  private async poll(): Promise<void> {
    const { pollMs = 2_000, concurrency = 2, logger } = this.options;
    while (!this.stopped) {
      let claimed = false;
      if (this.active < concurrency) {
        try {
          const job = await this.store.claim(this.options.workerId, Object.keys(this.handlers));
          if (job) {
            claimed = true;
            this.active += 1;
            void this.execute(job)
              .catch((error: unknown) =>
                logger.error({ jobId: job.id, error: describe(error) }, "Traitement abandonné."),
              )
              .finally(() => {
                this.active -= 1;
              });
          }
        } catch (error) {
          logger.warn({ error: describe(error) }, "Prise en charge impossible, nouvel essai.");
        }
      }
      if (!claimed) await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  private async policyFor(kind: string): Promise<JobPolicy | null> {
    const cached = this.policies.get(kind);
    if (cached && Date.now() - cached.at < 30_000) return cached.policy;
    const policy = await this.store.getPolicy(kind).catch(() => null);
    this.policies.set(kind, { at: Date.now(), policy });
    return policy;
  }

  private async execute(job: Job): Promise<void> {
    const { workerId, logger, heartbeatMs = 15_000 } = this.options;
    const trace = createJobTrace(this.store, job.id, logger);
    const handler = this.handlers[job.kind];
    await trace.info(
      "demarrage",
      `Tentative ${job.attempts}/${job.maxAttempts} prise en charge par ${workerId}.`,
    );
    if (!handler) {
      await this.store.fail(job.id, workerId, `Aucun exécuteur pour « ${job.kind} ».`, false);
      return;
    }
    const policy = await this.policyFor(job.kind);
    const timeoutMs = (policy?.timeoutSeconds ?? 300) * 1000;
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new DOMException("Délai dépassé", "TimeoutError")),
      timeoutMs,
    );
    let lost = false;
    const heartbeat = setInterval(() => {
      void this.store
        .heartbeat(job.id, workerId)
        .then((owned) => {
          if (!owned && !lost) {
            lost = true;
            controller.abort(new Error("Traitement repris par un autre moteur ou annulé."));
          }
        })
        .catch((error: unknown) =>
          logger.warn({ jobId: job.id, error: describe(error) }, "Battement non enregistré."),
        );
    }, heartbeatMs);

    try {
      const result = await handler({ job, trace, signal: controller.signal });
      if (lost) return;
      const done = await this.store.complete(job.id, workerId, result);
      if (done) await trace.info("termine", "Traitement terminé.");
    } catch (error) {
      if (lost) return;
      const retryable = isRetryable(error);
      const message =
        controller.signal.aborted && controller.signal.reason instanceof DOMException
          ? `Délai de ${Math.round(timeoutMs / 1000)} s dépassé.`
          : describe(error);
      await trace.error("echec", message, { retryable });
      const outcome = await this.store.fail(job.id, workerId, message, retryable);
      logger.warn({ jobId: job.id, kind: job.kind, outcome, retryable }, "Traitement en échec.");
      if (
        outcome === "failed" &&
        policy?.notifyOnFailure !== false &&
        this.options.onFinalFailure
      ) {
        await this.options
          .onFinalFailure(job, message)
          .catch((notifyError: unknown) =>
            logger.warn(
              { jobId: job.id, error: describe(notifyError) },
              "Alerte d'échec non envoyée.",
            ),
          );
      }
    } finally {
      clearTimeout(timeout);
      clearInterval(heartbeat);
    }
  }
}
