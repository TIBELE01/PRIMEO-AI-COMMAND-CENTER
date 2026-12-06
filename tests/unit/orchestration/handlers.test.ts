import { createJobHandlers, Orchestrator, type HandlerDeps } from "@primeo/orchestration";
import type { AgentSummary, ConsistencyReport, Job } from "@primeo/shared";
import { describe, expect, it, vi } from "vitest";

const job = (kind: Job["kind"], payload: Record<string, unknown> = {}): Job => ({
  id: "00000000-0000-4000-8000-0000000000aa",
  kind,
  status: "running",
  priority: 5,
  title: "T",
  attempts: 1,
  maxAttempts: 3,
  runAt: "2027-01-01T00:00:00.000Z",
  error: null,
  result: null,
  payload,
  lockedBy: "w",
  heartbeatAt: null,
  startedAt: null,
  finishedAt: null,
  agentId: null,
  agentName: null,
  missionId: null,
  scheduledTaskId: null,
  createdAt: "2027-01-01T00:00:00.000Z",
});
const trace = {
  info: vi.fn(async () => undefined),
  warn: vi.fn(async () => undefined),
  error: vi.fn(async () => undefined),
};
const signal = new AbortController().signal;
const DG = {
  id: "00000000-0000-4000-8000-000000000001",
  displayName: "Directeur général IA",
  title: "Directeur général",
  status: "active",
  responsibilities: [],
  personality: "",
  departmentName: null,
} as unknown as AgentSummary;

function deps(overrides: Partial<HandlerDeps> = {}, evaluation = { value: 7, breached: true }) {
  const jobs = {
    evaluateIndicator: vi.fn(async () => evaluation),
    consistency: vi.fn(async (): Promise<ConsistencyReport> => ({
      checkedAt: "2027-01-01T00:00:00.000Z",
      count: 0,
      findings: [],
    })),
  };
  const notify = vi.fn(async (_draft: unknown) => ({ recipients: 1 }));
  const publishReport = vi.fn(async (_input: unknown) => ({
    id: "00000000-0000-4000-8000-0000000000cc",
  }));
  const full: HandlerDeps = {
    jobs: jobs as never,
    orchestrator: new Orchestrator({
      listAgents: async () => [DG],
      getMission: async () => null,
      invoke: vi.fn() as never,
    }),
    notify,
    publishReport,
    listAgents: async () => [DG],
    ...overrides,
  };
  return { handlers: createJobHandlers(full), jobs, notify, publishReport };
}

describe("exécuteurs de traitements planifiés", () => {
  it("surveillance d'indicateur : alerte dédoublonnée quand le seuil est franchi", async () => {
    const { handlers, notify } = deps();
    const result = await handlers.indicator_watch({
      job: job("indicator_watch", { indicator: "late_missions", operator: "gt", threshold: 3 }),
      trace,
      signal,
    });
    expect(result).toMatchObject({ breached: true, value: 7, notified: 1 });
    const draft = notify.mock.calls[0]![0] as { type: string; dedupeKey: string; title: string };
    expect(draft.type).toBe("alert");
    expect(draft.dedupeKey).toMatch(/^indicator:late_missions:\d{4}-\d{2}-\d{2}$/);
    expect(draft.title).toContain("Missions en retard");
  });

  it("surveillance d'indicateur : pas d'alerte sous le seuil", async () => {
    const { handlers, notify } = deps({}, { value: 1, breached: false });
    const result = await handlers.indicator_watch({
      job: job("indicator_watch", { indicator: "late_missions", operator: "gt", threshold: 3 }),
      trace,
      signal,
    });
    expect(result).toEqual({ breached: false, value: 1 });
    expect(notify).not.toHaveBeenCalled();
  });

  it("surveillance d'indicateur : charge utile invalide → erreur", async () => {
    const { handlers } = deps();
    await expect(
      handlers.indicator_watch({ job: job("indicator_watch", { indicator: "x" }), trace, signal }),
    ).rejects.toThrow();
  });

  it("contrôle de cohérence : alerte seulement s'il y a des anomalies", async () => {
    const clean = deps();
    await clean.handlers.consistency_check({ job: job("consistency_check"), trace, signal });
    expect(clean.notify).not.toHaveBeenCalled();

    const dirty = deps();
    dirty.jobs.consistency.mockResolvedValue({
      checkedAt: "2027-01-01T00:00:00.000Z",
      count: 1,
      findings: [
        {
          code: "no_lead",
          severity: "critical",
          entity: "mission",
          entityId: "00000000-0000-4000-8000-0000000000dd",
          message: "Mission sans responsable",
        },
      ],
    });
    const result = await dirty.handlers.consistency_check({
      job: job("consistency_check"),
      trace,
      signal,
    });
    expect(result.count).toBe(1);
    expect(dirty.notify.mock.calls[0]![0]).toMatchObject({
      severity: "critical",
      dedupeKey: expect.stringMatching(/^consistency:/),
    });
  });

  it("rapport périodique : indicateurs réels, rapport publié par la direction générale, notification", async () => {
    const { handlers, publishReport, notify } = deps();
    const result = await handlers.periodic_report({
      job: job("periodic_report", { period: "weekly" }),
      trace,
      signal,
    });
    expect(result.reportId).toBe("00000000-0000-4000-8000-0000000000cc");
    const report = publishReport.mock.calls[0]![0] as {
      agentId: string;
      reportType: string;
      content: string;
    };
    expect(report).toMatchObject({ agentId: DG.id, reportType: "weekly" });
    expect(report.content).toContain("Missions en retard : 7");
    expect(notify.mock.calls[0]![0]).toMatchObject({
      type: "report_published",
      entityType: "report",
    });
  });

  it("rapport périodique sans directeur général actif : échec définitif", async () => {
    const { handlers } = deps({ listAgents: async () => [] });
    await expect(
      handlers.periodic_report({ job: job("periodic_report", {}), trace, signal }),
    ).rejects.toMatchObject({ retryable: false });
  });
});
