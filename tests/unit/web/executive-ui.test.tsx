// @vitest-environment jsdom
import type { AlertList, ExecutiveOverview, PerformanceOverview } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertsCenter } from "../../../apps/web/src/components/executive/alerts-center";
import {
  ExecutiveDashboard,
  resolveLayout,
} from "../../../apps/web/src/components/executive/dashboard";
import { PerformanceCenter } from "../../../apps/web/src/components/executive/performance-center";
import { expectNoA11yViolations } from "../ui/a11y";

vi.mock("../../../apps/web/node_modules/next/navigation.js", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
const iso = "2026-06-01T10:00:00.000Z";
const ID = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";

const alert = (over: Partial<AlertList["items"][number]> = {}): AlertList["items"][number] => ({
  id: ID,
  reference: "AL-2026-000001",
  severity: "critical",
  category: "risk",
  title: "Budget quasi épuisé",
  description: "Le budget du mois atteint 95 %.",
  sourceType: "agent",
  agentId: null,
  agentName: "Clara",
  missionId: null,
  missionReference: null,
  status: "open",
  qualification: null,
  assignedAgentId: null,
  assignedAgentName: null,
  escalationMissionId: null,
  escalationMissionReference: null,
  escalatedAt: null,
  linkPath: null,
  occurrences: 1,
  firstSeenAt: iso,
  lastSeenAt: iso,
  resolvedAt: null,
  resolutionNote: null,
  details: null,
  ...over,
});
const alertList = (items = [alert()]): AlertList => ({
  total: items.length,
  counts: {
    active: items.length,
    critical: 1,
    warning: 0,
    info: 0,
    escalated: 0,
    unqualified: 1,
    closed24h: 0,
  },
  items,
});

describe("Centre d'alertes", () => {
  const actions = () => ({
    list: vi.fn().mockResolvedValue({ ok: true, data: alertList([]) }),
    get: vi.fn().mockResolvedValue({ ok: true, data: { ...alert(), events: [] } }),
    qualify: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
    setStatus: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
    comment: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
    escalate: vi.fn().mockResolvedValue({ ok: true, data: { missionId: null } }),
  });

  it("affiche les alertes, sans violation d'accessibilité", async () => {
    const { container } = wrap(
      <AlertsCenter initial={alertList()} canManage actions={actions()} />,
    );
    expect(screen.getByText("Budget quasi épuisé")).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("qualifie une alerte via l'action serveur", async () => {
    const a = actions();
    wrap(<AlertsCenter initial={alertList()} canManage actions={a} />);
    await userEvent.click(screen.getByRole("button", { name: /Budget quasi épuisé/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Confirmée" }));
    await waitFor(() => expect(a.qualify).toHaveBeenCalledWith(ID, "confirmed", undefined));
  });

  it("sans droit de gestion : aucune action de traitement", async () => {
    wrap(<AlertsCenter initial={alertList()} canManage={false} actions={actions()} />);
    await userEvent.click(screen.getByRole("button", { name: /Budget quasi épuisé/ }));
    expect(screen.queryByRole("button", { name: "Marquer résolue" })).toBeNull();
  });

  it("montre un état vide clair", () => {
    wrap(<AlertsCenter initial={alertList([])} canManage actions={actions()} />);
    expect(screen.getByText("Aucune alerte")).toBeTruthy();
  });
});

describe("Tableau de bord exécutif", () => {
  it("la mise en page par défaut contient tous les blocs, une mise en page enregistrée est respectée", () => {
    const defaults = resolveLayout(null);
    expect(defaults.length).toBe(9);
    const custom = resolveLayout({
      widgets: [{ id: "budget", visible: false, size: "full" }],
    });
    expect(custom[0]).toEqual({ id: "budget", visible: false, size: "full" });
    expect(custom.length).toBe(9);
  });

  const overview: ExecutiveOverview = {
    generatedAt: iso,
    alerts: { active: 1, critical: 1, warning: 0, unqualified: 1, escalated: 0, items: [alert()] },
    budget: {
      monthStart: iso,
      budgetUsd: 100,
      spentUsd: 40,
      percent: 40,
      alertPercent: 80,
      hardStop: false,
      warning: false,
      exceeded: false,
    },
  };
  const actions = () => ({
    refresh: vi.fn().mockResolvedValue({ ok: true, data: overview }),
    saveLayout: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
    resetLayout: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
  });

  it("n'affiche que les sections renvoyées par l'API (droits)", async () => {
    const { container } = wrap(
      <ExecutiveDashboard initial={overview} layout={null} actions={actions()} />,
    );
    expect(screen.getByRole("region", { name: "Alertes" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Budget d'IA" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Missions" })).toBeNull();
    await expectNoA11yViolations(container);
  });

  it("masquer un bloc puis enregistrer envoie la mise en page", async () => {
    const a = actions();
    wrap(<ExecutiveDashboard initial={overview} layout={null} actions={a} />);
    await userEvent.click(screen.getByRole("button", { name: "Personnaliser" }));
    await userEvent.click(screen.getAllByRole("button", { name: "Masquer" })[0] as HTMLElement);
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(a.saveLayout).toHaveBeenCalledTimes(1));
    const sent = a.saveLayout.mock.calls[0]?.[0] as { widgets: Array<{ visible: boolean }> };
    expect(sent.widgets.some((w) => w.visible === false)).toBe(true);
  });
});

describe("Performance Center", () => {
  const overview: PerformanceOverview = {
    generatedAt: iso,
    scopes: [
      {
        kind: "agent",
        id: ID,
        name: "Clara",
        title: "Directrice commerciale",
        department: "Ventes",
        objectives: [],
        looseKpis: [
          {
            id: "11111111-2222-4333-8444-555555555555",
            name: "Missions terminées",
            description: null,
            unit: "missions",
            direction: "higher_is_better",
            targetValue: 10,
            metric: "missions_completed",
            windowDays: 30,
            objectiveId: null,
            archivedAt: null,
            latest: { value: 4, at: iso, source: "auto" },
            previous: null,
            state: { status: "off_track", progress: 40 },
            series: [],
          },
        ],
        summary: { onTrack: 0, atRisk: 0, offTrack: 1, noData: 0, score: 40 },
      },
    ],
  };
  const actions = () => ({
    refresh: vi.fn().mockResolvedValue({ ok: true, data: overview }),
    compare: vi.fn(),
    series: vi.fn().mockResolvedValue({
      ok: true,
      data: {
        kpiId: "11111111-2222-4333-8444-555555555555",
        name: "Missions terminées",
        unit: "missions",
        targetValue: 10,
        direction: "higher_is_better",
        points: [],
      },
    }),
    createObjective: vi.fn(),
    archiveObjective: vi.fn(),
    createKpi: vi.fn(),
    archiveKpi: vi.fn(),
    record: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
    applyDefaults: vi.fn(),
  });

  it("affiche l'état des indicateurs et enregistre une mesure manuelle", async () => {
    const a = actions();
    const { container } = wrap(
      <PerformanceCenter initial={overview} initialCompare={null} canManage actions={a} />,
    );
    expect(screen.getByText("Hors cible")).toBeTruthy();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole("button", { name: /Missions terminées/ }));
    await userEvent.type(await screen.findByLabelText(/Nouvelle mesure/), "7,5");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(a.record).toHaveBeenCalledWith("11111111-2222-4333-8444-555555555555", 7.5, undefined),
    );
  });
});
