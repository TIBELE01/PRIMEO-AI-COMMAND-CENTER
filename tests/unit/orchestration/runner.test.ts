import { AIProviderError } from "@primeo/ai-engine";
import {
  createJobTrace,
  isRetryable,
  JobRunner,
  OrchestrationError,
  type JobHandler,
} from "@primeo/orchestration";
import type { JobStore } from "@primeo/integrations/supabase";
import type { Job, JobPolicy } from "@primeo/shared";
import { describe, expect, it, vi } from "vitest";

const job = (overrides: Partial<Job> = {}): Job => ({
  id: "00000000-0000-4000-8000-0000000000aa",
  kind: "orchestrate",
  status: "running",
  priority: 5,
  title: "T",
  attempts: 1,
  maxAttempts: 3,
  runAt: "2027-01-01T00:00:00.000Z",
  error: null,
  result: null,
  payload: {},
  lockedBy: "w",
  heartbeatAt: null,
  startedAt: null,
  finishedAt: null,
  agentId: null,
  agentName: null,
  missionId: null,
  scheduledTaskId: null,
  createdAt: "2027-01-01T00:00:00.000Z",
  ...overrides,
});

const policy = (overrides: Partial<JobPolicy> = {}): JobPolicy => ({
  kind: "orchestrate",
  title: "",
  description: null,
  isEnabled: true,
  retryEnabled: true,
  maxAttempts: 3,
  backoffSeconds: 30,
  backoffFactor: 2,
  maxBackoffSeconds: 600,
  timeoutSeconds: 5,
  heartbeatTimeoutSeconds: 60,
  notifyOnFailure: true,
  ...overrides,
});

function fakeStore(queue: Job[], p: JobPolicy = policy()) {
  const log: string[] = [];
  const store = {
    claim: vi.fn(async () => queue.shift() ?? null),
    getPolicy: vi.fn(async () => p),
    heartbeat: vi.fn(async () => true),
    log: vi.fn(
      async (_id: string, level: string, step: string) => void log.push(`${level}:${step}`),
    ),
    complete: vi.fn(async () => true),
    fail: vi.fn(async () => "queued"),
    beat: vi.fn(async () => undefined),
    tick: vi.fn(async () => ({ enqueued: 0, reaped: 0, missionOccurrences: 0 })),
  };
  return { store: store as unknown as JobStore & typeof store, log };
}

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const runner = (store: JobStore, handlers: Record<string, JobHandler>, extra = {}) =>
  new JobRunner(store, handlers, { workerId: "w", logger, heartbeatMs: 20, ...extra });

describe("exécuteur de la file", () => {
  it("file vide : ne fait rien", async () => {
    const { store } = fakeStore([]);
    expect(await runner(store, {}).runOnce()).toBe(false);
  });

  it("succès : le résultat est enregistré et l'étape consignée", async () => {
    const { store, log } = fakeStore([job()]);
    const handler: JobHandler = async ({ trace }) => {
      await trace.info("travail", "ok");
      return { done: true };
    };
    expect(await runner(store, { orchestrate: handler }).runOnce()).toBe(true);
    expect(store.complete).toHaveBeenCalledWith(job().id, "w", { done: true });
    expect(store.fail).not.toHaveBeenCalled();
    expect(log).toContain("info:travail");
  });

  it("échec relançable (surcharge du modèle) : relance demandée", async () => {
    const { store } = fakeStore([job()]);
    const handler: JobHandler = async () => {
      throw new AIProviderError({
        provider: "anthropic",
        kind: "overloaded",
        message: "surcharge",
      } as never);
    };
    await runner(store, { orchestrate: handler }).runOnce();
    expect(store.fail).toHaveBeenCalledWith(
      job().id,
      "w",
      expect.stringContaining("surcharge"),
      true,
    );
  });

  it("échec définitif (crédit épuisé) : aucune relance", async () => {
    const { store } = fakeStore([job()]);
    const handler: JobHandler = async () => {
      throw new AIProviderError({ provider: "deepseek", kind: "billing", message: "402" } as never);
    };
    await runner(store, { orchestrate: handler }).runOnce();
    expect(store.fail).toHaveBeenCalledWith(job().id, "w", expect.any(String), false);
  });

  it("délai maximal : le traitement est interrompu, l'échec est relançable", async () => {
    const { store } = fakeStore([job()], policy({ timeoutSeconds: 5 }));
    vi.useFakeTimers();
    try {
      const handler: JobHandler = ({ signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      const pending = runner(store, { orchestrate: handler }).runOnce();
      await vi.advanceTimersByTimeAsync(5_100);
      await pending;
      expect(store.fail).toHaveBeenCalledWith(
        job().id,
        "w",
        expect.stringContaining("Délai de 5 s"),
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("battement : le traitement long bat régulièrement", async () => {
    const { store } = fakeStore([job()]);
    const handler: JobHandler = async () => {
      await new Promise((resolve) => setTimeout(resolve, 90));
      return {};
    };
    await runner(store, { orchestrate: handler }).runOnce();
    expect(store.heartbeat.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("traitement repris par un autre moteur : il s'arrête sans rien écrire", async () => {
    const { store } = fakeStore([job()]);
    store.heartbeat.mockResolvedValue(false);
    const handler: JobHandler = ({ signal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("repris"))),
      );
    await runner(store, { orchestrate: handler }).runOnce();
    expect(store.complete).not.toHaveBeenCalled();
    expect(store.fail).not.toHaveBeenCalled();
  });

  it("type sans exécuteur : échec définitif", async () => {
    const { store } = fakeStore([job({ kind: "consistency_check" })]);
    store.claim.mockResolvedValueOnce(job({ kind: "consistency_check" }));
    await runner(store, { orchestrate: async () => ({}) }).runOnce();
    expect(store.fail).toHaveBeenCalledWith(
      job().id,
      "w",
      expect.stringContaining("Aucun exécuteur"),
      false,
    );
  });

  it("échec définitif : l'alerte est envoyée seulement quand la base répond « failed »", async () => {
    const onFinalFailure = vi.fn(async () => undefined);
    const handler: JobHandler = async () => {
      throw new Error("boum");
    };
    const retried = fakeStore([job()]);
    await runner(retried.store, { orchestrate: handler }, { onFinalFailure }).runOnce();
    expect(onFinalFailure).not.toHaveBeenCalled();

    const final = fakeStore([job()]);
    final.store.fail.mockResolvedValue("failed");
    await runner(final.store, { orchestrate: handler }, { onFinalFailure }).runOnce();
    expect(onFinalFailure).toHaveBeenCalledTimes(1);

    const silent = fakeStore([job()], policy({ notifyOnFailure: false }));
    silent.store.fail.mockResolvedValue("failed");
    await runner(silent.store, { orchestrate: handler }, { onFinalFailure }).runOnce();
    expect(onFinalFailure).toHaveBeenCalledTimes(1);
  });

  it("le journal ne fait jamais échouer le traitement", async () => {
    const { store } = fakeStore([]);
    store.log.mockRejectedValue(new Error("base indisponible"));
    await expect(createJobTrace(store, "id", logger).info("a", "b")).resolves.toBeUndefined();
  });

  it("start/stop : bat, planifie et traite en continu", async () => {
    const { store } = fakeStore([job(), job({ id: "00000000-0000-4000-8000-0000000000bb" })]);
    const r = runner(store, { orchestrate: async () => ({}) }, { pollMs: 10, tickMs: 25 });
    r.start();
    await vi.waitFor(() => expect(store.complete).toHaveBeenCalledTimes(2), { timeout: 2000 });
    await vi.waitFor(() => expect(store.tick).toHaveBeenCalled(), { timeout: 2000 });
    await r.stop();
    expect(store.beat).toHaveBeenCalled();
  });
});

describe("classification des erreurs", () => {
  it("relançable ou définitive", () => {
    expect(isRetryable(new Error("réseau"))).toBe(true);
    expect(isRetryable(new OrchestrationError("x", false))).toBe(false);
    expect(isRetryable(new OrchestrationError("x", true))).toBe(true);
    expect(isRetryable(new DOMException("t", "TimeoutError"))).toBe(true);
    expect(isRetryable(Object.assign(new Error("x"), { code: "validation_error" }))).toBe(false);
  });
});
