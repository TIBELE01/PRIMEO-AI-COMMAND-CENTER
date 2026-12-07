import {
  buildDirectorReportPrompt,
  createJobHandlers,
  extractJsonObject,
  Orchestrator,
  summarize,
  type HandlerDeps,
} from "@primeo/orchestration";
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

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const MEETING = {
  id: "00000000-0000-4000-8000-0000000000b1",
  reference: "RD-2027-000001",
  title: "Revue T1",
  objective: null,
  participants: [
    {
      agentId: AGENT_ID,
      slug: "dg",
      name: "Directeur général IA",
      title: null,
      department: "Direction",
    },
  ],
  agenda: [
    {
      id: "00000000-0000-4000-8000-0000000000b2",
      position: 1,
      title: "Budget",
      description: null,
      status: "discussed",
      outcome: null,
    },
  ],
} as never;

const BUDGET_OK = {
  monthStart: "2027-01-01",
  budgetUsd: 20,
  spentUsd: 1,
  percent: 5,
  alertPercent: 80,
  hardStop: false,
  warning: false,
  exceeded: false,
};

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
  const executive = {
    periodFacts: vi.fn(async () => ({ missions: { completed: 3 } })),
    publishReport: vi.fn(async (_input: unknown) => ({ id: "rep-1", created: true })),
    snapshotKpis: vi.fn(async () => ({ measured: 4 })),
    getMeeting: vi.fn(async () => MEETING),
    transcript: vi.fn(async () => ({
      messages: [
        { at: "2027-01-01T00:00:00.000Z", sender: "PDG", agentId: null, content: "Bonjour" },
      ],
    })),
    saveMinutes: vi.fn(async (_id: string, _draft: unknown) => ({ actions: 1, reportId: "rep-2" })),
    raiseAlert: vi.fn(async (_input: unknown) => ({ id: "alert-1" })),
  };
  const invokeAgent = vi.fn(async (_request: unknown, _options: unknown) => ({
    reply:
      "# Rapport hebdomadaire\n\nTrois missions terminées cette semaine, aucune en retard.\n\n## Détail\n- RAS",
  }));
  const meetings = {
    loadRoom: vi.fn(async (_id: string): Promise<unknown | null> => ({ room: true })),
    runRound: vi.fn(async (_room: unknown, _trigger: unknown, _options: unknown) => ({
      spoke: 2,
      passed: 1,
    })),
  };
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
    knowledge: {
      pending: async () => [],
      replace: async () => 0,
      prune: async () => 0,
    } as never,
    readDocument: async () => null,
    budgetStatus: async () => BUDGET_OK,
    executeApproval: async () => ({ status: "executed" as const, summary: "ok" }),
    executive: executive as never,
    invokeAgent,
    meetings,
    ...overrides,
  };
  return {
    handlers: createJobHandlers(full),
    jobs,
    notify,
    publishReport,
    executive,
    invokeAgent,
    meetings,
  };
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

  const source = (id: string, text: string | null, fileId: string | null = null) => ({
    source_type: "mission",
    source_id: id,
    source_hash: `h-${id}`,
    title: `Mission ${id}`,
    text,
    file_id: fileId,
    agent_ids: ["00000000-0000-4000-8000-000000000001"],
  });

  it("indexation de la mémoire : découpe, vectorise (384 dim.) et enregistre chaque source", async () => {
    const replace = vi.fn(async (input: { chunks: unknown[] }) => input.chunks.length);
    const { handlers } = deps({
      knowledge: {
        pending: async () => [source("1", "Budget Q2 gelé. ".repeat(200)), source("2", null)],
        replace,
        prune: async () => 3,
      } as never,
    });
    const result = await handlers.knowledge_index({ job: job("knowledge_index"), trace, signal });
    expect(result).toMatchObject({ indexed: 2, pruned: 3, failed: 0, embedder: "hashing-fr-384" });
    const first = replace.mock.calls[0]![0] as unknown as {
      chunks: { embedding: string }[];
    };
    expect(first.chunks.length).toBeGreaterThan(1);
    expect(first.chunks[0]!.embedding.split(",")).toHaveLength(384);
    // Source sans texte : enregistrée avec 0 fragment pour ne pas revenir à chaque passage.
    expect((replace.mock.calls[1]![0] as unknown as { chunks: unknown[] }).chunks).toEqual([]);
  });

  it("indexation : lit le texte des documents depuis le stockage", async () => {
    const replace = vi.fn(async () => 1);
    const readDocument = vi.fn(async () => ({ text: "Contenu du contrat signé." }));
    const { handlers } = deps({
      knowledge: {
        pending: async () => [source("9", null, "00000000-0000-4000-8000-0000000000ff")],
        replace,
        prune: async () => 0,
      } as never,
      readDocument,
    });
    await handlers.knowledge_index({ job: job("knowledge_index"), trace, signal });
    expect(readDocument).toHaveBeenCalledWith("00000000-0000-4000-8000-0000000000ff", 60_000);
  });

  it("indexation : une source en échec n'empêche pas les autres ; tout échouer est une erreur à réessayer", async () => {
    const replace = vi
      .fn()
      .mockRejectedValueOnce(new Error("base occupée"))
      .mockResolvedValueOnce(2);
    const { handlers } = deps({
      knowledge: {
        pending: async () => [source("1", "a"), source("2", "b")],
        replace,
        prune: async () => 0,
      } as never,
    });
    const partial = await handlers.knowledge_index({ job: job("knowledge_index"), trace, signal });
    expect(partial).toMatchObject({ indexed: 1, failed: 1 });

    const failing = deps({
      knowledge: {
        pending: async () => [source("1", "a")],
        replace: async () => {
          throw new Error("base occupée");
        },
        prune: async () => 0,
      } as never,
    });
    await expect(
      failing.handlers.knowledge_index({ job: job("knowledge_index"), trace, signal }),
    ).rejects.toMatchObject({ retryable: true });
  });

  it("contrôle du budget : silencieux sous le seuil", async () => {
    const { handlers, notify } = deps();
    const result = await handlers.budget_check({ job: job("budget_check"), trace, signal });
    expect(result).toMatchObject({ alerted: "none" });
    expect(notify).not.toHaveBeenCalled();
  });

  it("contrôle du budget : avertissement au seuil, alerte critique au dépassement, dédoublonnées par mois", async () => {
    const warn = deps({
      budgetStatus: async () => ({ ...BUDGET_OK, spentUsd: 17, percent: 85, warning: true }),
    });
    await warn.handlers.budget_check({ job: job("budget_check"), trace, signal });
    expect(warn.notify.mock.calls[0]![0]).toMatchObject({
      severity: "warning",
      dedupeKey: "ai-budget:warning:2027-01",
      linkPath: "/operations/costs",
    });

    const over = deps({
      budgetStatus: async () => ({
        ...BUDGET_OK,
        spentUsd: 25,
        percent: 125,
        warning: true,
        exceeded: true,
        hardStop: true,
      }),
    });
    const result = await over.handlers.budget_check({ job: job("budget_check"), trace, signal });
    expect(result).toMatchObject({ alerted: "exceeded" });
    const draft = over.notify.mock.calls[0]![0] as {
      severity: string;
      dedupeKey: string;
      body: string;
    };
    expect(draft).toMatchObject({ severity: "critical", dedupeKey: "ai-budget:exceeded:2027-01" });
    expect(draft.body).toContain("arrêt strict");
  });

  it("contrôle du budget : sans budget défini (0), aucune alerte", async () => {
    const { handlers, notify } = deps({
      budgetStatus: async () => ({ ...BUDGET_OK, budgetUsd: 0, percent: null, exceeded: true }),
    });
    const result = await handlers.budget_check({ job: job("budget_check"), trace, signal });
    expect(result).toMatchObject({ alerted: "none" });
    expect(notify).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------------------ P70–P75
  it("rapport d'un directeur : faits réels + instructions, publié comme rapport automatique", async () => {
    const { handlers, executive, invokeAgent } = deps();
    const result = await handlers.director_report({
      job: job("director_report", {
        agentId: AGENT_ID,
        period: "weekly",
        scheduleId: "00000000-0000-4000-8000-0000000000c1",
      }),
      trace,
      signal,
    });
    expect(result).toMatchObject({ reportId: "rep-1", created: true });
    const prompt = (invokeAgent.mock.calls[0]![0] as { message: string }).message;
    expect(prompt).toContain("instructions système");
    expect(prompt).toContain('"completed": 3');
    const published = executive.publishReport.mock.calls[0]![0] as Record<string, unknown>;
    expect(published).toMatchObject({ agentId: AGENT_ID, source: "auto", type: "weekly" });
    expect(published.periodStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(published.summary).toContain("Trois missions terminées");
  });

  it("rapport d'un directeur : agent inactif → abandon définitif ; réponse vide → nouvelle tentative", async () => {
    const inactive = deps({ listAgents: async () => [{ ...DG, status: "paused" } as never] });
    await expect(
      inactive.handlers.director_report({
        job: job("director_report", { agentId: AGENT_ID, period: "daily" }),
        trace,
        signal,
      }),
    ).rejects.toMatchObject({ retryable: false });

    const empty = deps();
    empty.invokeAgent.mockResolvedValueOnce({ reply: "ok" });
    await expect(
      empty.handlers.director_report({
        job: job("director_report", { agentId: AGENT_ID, period: "daily" }),
        trace,
        signal,
      }),
    ).rejects.toMatchObject({ retryable: true });
    expect(empty.executive.publishReport).not.toHaveBeenCalled();
  });

  it("mesure des indicateurs : délègue à la base", async () => {
    const { handlers, executive } = deps();
    const result = await handlers.kpi_snapshot({
      job: job("kpi_snapshot", { force: true }),
      trace,
      signal,
    });
    expect(result).toEqual({ measured: 4 });
    expect(executive.snapshotKpis).toHaveBeenCalledWith(true);
  });

  it("tour de parole : contributions et tours passés ; salle disparue ou personne n'a répondu → échec définitif", async () => {
    const { handlers, meetings } = deps();
    const payload = {
      meetingId: "00000000-0000-4000-8000-0000000000b1",
      mentions: ["dg"],
      instruction: "Votre avis ?",
    };
    const result = await handlers.meeting_round({
      job: job("meeting_round", payload),
      trace,
      signal,
    });
    expect(result).toEqual({ spoke: 2, passed: 1 });
    expect(meetings.runRound.mock.calls[0]![1]).toMatchObject({
      mentions: ["dg"],
      instruction: "Votre avis ?",
    });

    meetings.loadRoom.mockResolvedValueOnce(null);
    await expect(
      handlers.meeting_round({ job: job("meeting_round", payload), trace, signal }),
    ).rejects.toMatchObject({ retryable: false });

    meetings.runRound.mockResolvedValueOnce({ spoke: 0, passed: 0 });
    await expect(
      handlers.meeting_round({ job: job("meeting_round", payload), trace, signal }),
    ).rejects.toMatchObject({ retryable: false });
  });

  it("compte-rendu : JSON valide enregistré ; format invalide → nouvelle tentative, rien d'enregistré", async () => {
    const good = deps();
    good.invokeAgent.mockResolvedValueOnce({
      reply:
        "Voici le compte-rendu :\n```json\n" +
        JSON.stringify({
          summary: "Budget validé pour le trimestre.",
          minutes: "## Compte-rendu\n\nLe budget a été validé par tous.",
          decisions: ["Budget validé"],
          actions: [{ title: "Préparer le plan", ownerAgentId: AGENT_ID, priority: "high" }],
        }) +
        "\n```",
    });
    const result = await good.handlers.meeting_minutes({
      job: job("meeting_minutes", { meetingId: "00000000-0000-4000-8000-0000000000b1" }),
      trace,
      signal,
    });
    expect(result).toEqual({ actions: 1, reportId: "rep-2" });
    expect(good.executive.saveMinutes.mock.calls[0]![1]).toMatchObject({
      decisions: ["Budget validé"],
    });

    const bad = deps();
    bad.invokeAgent.mockResolvedValueOnce({ reply: "Je ne peux pas." });
    await expect(
      bad.handlers.meeting_minutes({
        job: job("meeting_minutes", { meetingId: "00000000-0000-4000-8000-0000000000b1" }),
        trace,
        signal,
      }),
    ).rejects.toMatchObject({ retryable: true });
    expect(bad.executive.saveMinutes).not.toHaveBeenCalled();
  });

  it("alertes : avec le centre d'alertes, un seuil franchi devient une alerte regroupée (pas de notification en double)", async () => {
    const raiseAlert = vi.fn(async (_input: unknown) => ({ id: "alert-1" }));
    const { handlers, notify } = deps({ raiseAlert });
    const out = await handlers.indicator_watch({
      job: job("indicator_watch", { indicator: "late_missions", operator: "gt", threshold: 3 }),
      trace,
      signal,
    });
    expect(out).toMatchObject({ breached: true, alertId: "alert-1" });
    expect(raiseAlert.mock.calls[0]![0]).toMatchObject({
      source: "indicator",
      category: "drift",
      dedupeKey: "indicator:late_missions",
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it("outils de texte : résumé, extraction JSON et consigne de rapport", () => {
    expect(summarize("# Titre\n\nPremière phrase **importante**.\n\nSuite.")).toBe(
      "Première phrase importante.",
    );
    expect(summarize("a".repeat(500), 50)).toHaveLength(50);
    expect(extractJsonObject('texte {"a":1} fin')).toEqual({ a: 1 });
    expect(extractJsonObject("pas de json")).toBeNull();
    expect(extractJsonObject("{cassé")).toBeNull();
    const prompt = buildDirectorReportPrompt({
      agentName: "X",
      period: "monthly",
      start: "2027-01-01",
      end: "2027-01-31",
      facts: { a: 1 },
    });
    expect(prompt).toContain("mensuel");
    expect(prompt).toContain("n'invente aucun chiffre");
  });
});
