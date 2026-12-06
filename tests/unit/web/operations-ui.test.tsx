// @vitest-environment jsdom
import type { JobList, ToolMatrix, AgentRuntime } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRuntimeBoard } from "../../../apps/web/src/components/operations/agent-runtime-board";
import { JobsBoard } from "../../../apps/web/src/components/operations/jobs-board";
import { ToolMatrixBoard } from "../../../apps/web/src/components/operations/tool-matrix";
import { expectNoA11yViolations } from "../ui/a11y";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("../../../apps/web/node_modules/next/navigation.js", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => "/operations",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  this.removeAttribute("open");
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
const iso = "2026-06-01T10:00:00.000Z";
const AGENT = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";

const job = (over: Partial<JobList["items"][number]> = {}): JobList["items"][number] => ({
  id: "11111111-2222-4333-8444-555555555555",
  kind: "orchestrate",
  status: "running",
  priority: 5,
  title: "Faire avancer la mission",
  attempts: 1,
  maxAttempts: 3,
  runAt: iso,
  error: null,
  result: null,
  payload: {},
  lockedBy: "w",
  heartbeatAt: iso,
  startedAt: iso,
  finishedAt: null,
  agentId: null,
  agentName: "Clara",
  missionId: null,
  scheduledTaskId: null,
  createdAt: iso,
  ...over,
});
const list = (over: Partial<JobList> = {}): JobList => ({
  items: [job()],
  counts: { queued: 2, running: 1, succeeded: 5, failed: 1, cancelled: 0 },
  engineAlive: true,
  ...over,
});

describe("file de traitement en direct", () => {
  it("affiche les traitements, leur statut et les compteurs, sans violation d'accessibilité", async () => {
    const { container } = wrap(
      <JobsBoard
        initial={list()}
        agents={[{ id: AGENT, name: "Clara" }]}
        canManage
        actions={{ refresh: vi.fn(), submit: vi.fn() }}
      />,
    );
    expect(screen.getByText("Faire avancer la mission")).toBeTruthy();
    expect(screen.getAllByText("En cours").length).toBeGreaterThan(0);
    expect(screen.getByText(/Orchestration · Clara/)).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("prévient quand aucun moteur n'est actif", () => {
    wrap(
      <JobsBoard
        initial={list({ engineAlive: false })}
        agents={[]}
        canManage
        actions={{ refresh: vi.fn(), submit: vi.fn() }}
      />,
    );
    expect(screen.getByText(/Aucun moteur de traitement actif/)).toBeTruthy();
  });

  it("met la demande en file sans bloquer l'interface", async () => {
    const submit = vi.fn(async () => ({ ok: true as const, data: { id: "x" } }));
    const user = userEvent.setup();
    wrap(
      <JobsBoard
        initial={list()}
        agents={[]}
        canManage
        actions={{ refresh: vi.fn(async () => ({ ok: true as const, data: list() })), submit }}
      />,
    );
    const button = screen.getByRole("button", { name: /Lancer en arrière-plan/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText("Demande"), "Fais le point");
    await user.click(button);
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({ type: "message", message: "Fais le point" }),
    );
  });

  it("sans droit de gestion : pas de formulaire de demande", () => {
    wrap(
      <JobsBoard
        initial={list()}
        agents={[]}
        canManage={false}
        actions={{ refresh: vi.fn(), submit: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: /Lancer en arrière-plan/ })).toBeNull();
  });

  it("se met à jour tout seul (interrogation régulière)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const refreshAction = vi.fn(async () => ({
      ok: true as const,
      data: list({
        items: [
          job({ status: "succeeded", title: "Mission terminée par le moteur", finishedAt: iso }),
        ],
      }),
    }));
    wrap(
      <JobsBoard
        initial={list()}
        agents={[]}
        canManage
        actions={{ refresh: refreshAction, submit: vi.fn() }}
      />,
    );
    await vi.advanceTimersByTimeAsync(3100);
    await waitFor(() => expect(screen.getByText("Mission terminée par le moteur")).toBeTruthy());
  });

  it("signale une actualisation indisponible sans perdre les données", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const refreshAction = vi.fn(async () => ({ ok: false as const, message: "x" }));
    wrap(
      <JobsBoard
        initial={list()}
        agents={[]}
        canManage
        actions={{ refresh: refreshAction, submit: vi.fn() }}
      />,
    );
    await vi.advanceTimersByTimeAsync(3100);
    await waitFor(() =>
      expect(screen.getByText(/Actualisation momentanément indisponible/)).toBeTruthy(),
    );
    expect(screen.getByText("Faire avancer la mission")).toBeTruthy();
  });
});

describe("surveillance des agents", () => {
  const runtime: AgentRuntime = {
    agentId: AGENT,
    name: "Clara",
    title: "Directrice financière",
    health: "stalled",
    running: 1,
    queued: 0,
    succeeded24h: 2,
    failed24h: 1,
    lastHeartbeatAt: iso,
    lastFinishedAt: iso,
    lastError: "Délai dépassé",
  };
  it("montre la santé, le battement et la dernière erreur", () => {
    wrap(
      <AgentRuntimeBoard
        initial={{ items: [runtime], engineAlive: true }}
        consistency={{
          checkedAt: iso,
          count: 1,
          findings: [
            {
              code: "x",
              severity: "warning",
              entity: "mission",
              entityId: "11111111-2222-4333-8444-555555555555",
              message: "Mission sans responsable",
            },
          ],
        }}
        refresh={vi.fn(async () => ({
          ok: true as const,
          data: { items: [runtime], engineAlive: true },
        }))}
      />,
    );
    expect(screen.getByText("Ne répond plus")).toBeTruthy();
    expect(screen.getByText(/Dernière erreur : Délai dépassé/)).toBeTruthy();
    expect(screen.getByText("Mission sans responsable")).toBeTruthy();
  });
});

describe("registre d'outils par agent", () => {
  const matrix: ToolMatrix = {
    tools: [
      {
        capability: "database.query",
        name: "database_query",
        title: "Lire les données",
        description: "Lecture",
        effect: "read",
      },
      {
        capability: "http.fetch",
        name: "http_fetch",
        title: "Appeler une API",
        description: "API externe",
        effect: "read",
      },
    ],
    agents: [
      {
        agentId: AGENT,
        name: "Clara",
        title: "Directrice",
        departmentName: "Finance",
        autonomyLevel: 2,
        cells: {
          "database.query": {
            granted: true,
            level: 1,
            expiresAt: null,
            constraints: { datasets: ["missions"] },
          },
          "http.fetch": { granted: false, level: null, expiresAt: null, constraints: {} },
        },
      },
    ],
  };
  it("accorde un outil, résume le périmètre et enregistre les contraintes", async () => {
    const setAccess = vi.fn(async () => ({ ok: true as const, data: null }));
    const setConstraints = vi.fn(async () => ({ ok: true as const, data: null }));
    const user = userEvent.setup();
    const { container } = wrap(
      <ToolMatrixBoard matrix={matrix} canManage actions={{ setAccess, setConstraints }} />,
    );
    expect(screen.getByText(/données : missions/)).toBeTruthy();
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole("checkbox", { name: /Appeler une API/ }));
    await waitFor(() => expect(setAccess).toHaveBeenCalledWith(AGENT, "http.fetch", true));

    await user.click(screen.getByRole("button", { name: "Périmètre" }));
    const datasets = await screen.findByLabelText(/Jeux de données consultables/);
    await user.clear(datasets);
    await user.type(datasets, "missions, reports");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(setConstraints).toHaveBeenCalledWith(AGENT, "database.query", {
        datasets: ["missions", "reports"],
      }),
    );
  });

  it("lecture seule : aucune case modifiable", () => {
    wrap(
      <ToolMatrixBoard
        matrix={matrix}
        canManage={false}
        actions={{ setAccess: vi.fn(), setConstraints: vi.fn() }}
      />,
    );
    for (const box of screen.getAllByRole("checkbox"))
      expect((box as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Périmètre" })).toBeNull();
  });
});
