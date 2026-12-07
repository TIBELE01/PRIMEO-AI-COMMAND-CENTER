// @vitest-environment jsdom
import type { Mission, MissionList } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MissionStatusBadge } from "../../../apps/web/src/components/missions/badges";
import { MissionDetail } from "../../../apps/web/src/components/missions/mission-detail";
import { MissionForm } from "../../../apps/web/src/components/missions/mission-form";
import { MissionsDashboard } from "../../../apps/web/src/components/missions/missions-dashboard";
import { expectNoA11yViolations } from "../ui/a11y";

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("../../../apps/web/node_modules/next/navigation.js", () => ({
  useRouter: () => ({ push, refresh }),
  usePathname: () => "/missions",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// jsdom n'implémente pas <dialog> : on reproduit l'ouverture et la fermeture.
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  this.removeAttribute("open");
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
const ok = <T,>(data: T) => ({ ok: true as const, data });

const AGENT_A = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const AGENT_B = "8a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const MISSION_ID = "11111111-2222-4333-8444-555555555555";
const iso = "2026-06-01T10:00:00.000Z";

const summary = (
  over: Partial<MissionList["items"][number]> = {},
): MissionList["items"][number] => ({
  id: MISSION_ID,
  reference: "MIS-0001",
  title: "Lancer l'offre premium",
  status: "in_progress",
  priority: "high",
  progress: 40,
  level: null,
  parentMissionId: null,
  dueAt: "2999-01-01T00:00:00.000Z",
  createdAt: iso,
  updatedAt: iso,
  assignees: [
    {
      agentId: AGENT_A,
      displayName: "Clara Finance",
      title: "Directrice financière",
      role: "lead",
    },
  ],
  ...over,
});

const list = (): MissionList => ({
  items: [
    summary(),
    summary({
      id: "99999999-2222-4333-8444-555555555555",
      reference: "MIS-0002",
      title: "Audit juridique",
      status: "awaiting_approval",
    }),
  ],
  total: 2,
  counts: { total: 2, byStatus: { in_progress: 1, awaiting_approval: 1 }, overdue: 0 },
});

const mission = (over: Partial<Mission> = {}): Mission => ({
  ...summary(),
  description: "Description détaillée",
  objective: "Gagner des parts de marché",
  deliverable: "Plan de lancement",
  resultSummary: null,
  metadata: {},
  startedAt: iso,
  submittedAt: null,
  validatedAt: null,
  validatedByName: null,
  completedAt: null,
  createdByName: "Ada PDG",
  allowedTransitions: ["awaiting_approval", "blocked", "failed", "cancelled"],
  events: [
    {
      id: 1,
      type: "created",
      fromStatus: null,
      toStatus: "draft",
      progress: null,
      note: null,
      actorType: "user",
      actorName: "Ada PDG",
      createdAt: iso,
    },
  ],
  reports: [],
  files: [],
  conversations: [],
  deliverables: [],
  comments: [],
  ...over,
});

describe("badge de statut", () => {
  it("affiche le même libellé que la méta partagée", () => {
    render(<MissionStatusBadge status="awaiting_approval" />);
    expect(screen.getByText("À valider")).toBeTruthy();
  });
});

describe("tableau de bord des missions", () => {
  it("liste les missions comme des liens vers leur détail et signale celles à valider", async () => {
    const { container } = render(
      <MissionsDashboard
        list={list()}
        params={{}}
        directors={[{ id: AGENT_A, name: "Clara Finance" }]}
      />,
    );
    const link = screen.getByRole("link", { name: /Lancer l'offre premium/ });
    expect(link.getAttribute("href")).toBe(`/missions/${MISSION_ID}`);
    expect(screen.getByText(/à traiter/i)).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("montre un état vide quand aucune mission ne correspond", () => {
    render(
      <MissionsDashboard
        list={{ items: [], total: 0, counts: { total: 0, byStatus: {}, overdue: 0 } }}
        params={{}}
        directors={[]}
      />,
    );
    expect(screen.queryByRole("link", { name: /MIS-/ })).toBeNull();
  });
});

describe("formulaire de création", () => {
  const agents = [
    {
      id: AGENT_A,
      displayName: "Clara Finance",
      title: "Directrice financière",
      departmentName: "Finance",
    },
    {
      id: AGENT_B,
      displayName: "Marc Marketing",
      title: "Directeur marketing",
      departmentName: null,
    },
  ];

  it("propose des directeurs, les ajoute et envoie la mission assignée", async () => {
    const user = userEvent.setup();
    const create = vi.fn().mockResolvedValue(ok(mission()));
    const suggest = vi.fn().mockResolvedValue(
      ok({
        items: [
          {
            agentId: AGENT_A,
            displayName: "Clara Finance",
            title: "Directrice financière",
            departmentName: "Finance",
            score: 90,
            reasons: ["budget"],
            suggestedRole: "lead",
          },
        ],
      }),
    );
    wrap(<MissionForm agents={agents} actions={{ create, suggest }} />);

    await user.type(screen.getByLabelText(/Titre/), "Budget annuel");
    await user.click(screen.getByRole("button", { name: /suggérer|proposer/i }));
    await waitFor(() => expect(suggest).toHaveBeenCalled());
    await user.click(await screen.findByRole("button", { name: /^Ajouter$/ }));
    await user.click(
      screen.getByRole("button", { name: /Créer (et assigner la mission|le brouillon)/i }),
    );

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![0].assignments).toEqual([{ agentId: AGENT_A, role: "lead" }]);
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/missions/${MISSION_ID}`));
  });

  it("affiche l'erreur renvoyée par l'API", async () => {
    const user = userEvent.setup();
    const create = vi.fn().mockResolvedValue({ ok: false, message: "Titre invalide." });
    wrap(<MissionForm agents={agents} actions={{ create, suggest: vi.fn() }} />);
    await user.type(screen.getByLabelText(/Titre/), "x");
    await user.click(
      screen.getByRole("button", { name: /Créer (et assigner la mission|le brouillon)/i }),
    );
    expect(await screen.findByText("Titre invalide.")).toBeTruthy();
  });
});

describe("détail d'une mission", () => {
  const actions = () => ({
    update: vi.fn().mockResolvedValue(ok(mission())),
    assign: vi.fn().mockResolvedValue(ok(mission())),
    changeStatus: vi.fn().mockResolvedValue(ok(mission())),
    remove: vi.fn().mockResolvedValue(ok(null)),
    submitDeliverable: vi.fn().mockResolvedValue(ok({ id: MISSION_ID })),
    reviewDeliverable: vi.fn().mockResolvedValue(ok(null)),
    saveAsTemplate: vi.fn().mockResolvedValue(ok({})),
    discussion: {
      post: vi.fn().mockResolvedValue(ok({ id: MISSION_ID })),
      remove: vi.fn().mockResolvedValue(ok(null)),
    },
  });
  const DELIVERABLE = {
    id: "22222222-3333-4444-8555-666666666666",
    missionId: MISSION_ID,
    version: 1,
    kind: "report" as const,
    title: "Rapport T1",
    content: "Contenu du rapport",
    status: "submitted" as const,
    authorName: "Clara Finance",
    submittedByName: "Ada PDG",
    reviewNote: null,
    reviewedByName: null,
    reviewedAt: null,
    createdAt: iso,
  };

  it("présente description, directeurs, historique et la frise du cycle de vie", async () => {
    const { container } = wrap(
      <MissionDetail mission={mission()} agents={[]} canManage actions={actions()} />,
    );
    expect(screen.getByText("Description détaillée")).toBeTruthy();
    expect(screen.getAllByText("Clara Finance").length).toBeGreaterThan(0);
    expect(screen.getByText("Mission créée")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Cycle de vie" })).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("« Soumettre le livrable » ouvre la remise d'un livrable structuré", async () => {
    const user = userEvent.setup();
    const a = actions();
    wrap(
      <MissionDetail
        mission={mission({
          assignees: [
            { agentId: AGENT_A, displayName: "Clara Finance", title: "CFO", role: "lead" },
          ],
        })}
        agents={[]}
        canManage
        actions={a}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Soumettre le livrable" }));
    const dialog = await screen.findByRole("dialog", { name: "Remettre un livrable" });
    expect(a.changeStatus).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText("Titre"), "Plan de lancement");
    await user.type(within(dialog).getByLabelText("Contenu"), "Les étapes du plan");
    await user.click(within(dialog).getByRole("button", { name: "Remettre pour validation" }));
    await waitFor(() => expect(a.submitDeliverable).toHaveBeenCalled());
    expect(a.submitDeliverable.mock.calls[0]![0]).toMatchObject({
      kind: "report",
      title: "Plan de lancement",
      content: "Les étapes du plan",
      agentId: null,
    });
  });

  it("présente les livrables remis et la décision du PDG sur une mission à valider", async () => {
    const user = userEvent.setup();
    const a = actions();
    wrap(
      <MissionDetail
        mission={mission({
          status: "awaiting_approval",
          allowedTransitions: ["validated", "in_progress"],
          deliverables: [DELIVERABLE],
        })}
        agents={[]}
        canManage
        actions={a}
      />,
    );
    expect(screen.getByText("Rapport T1")).toBeTruthy();
    expect(screen.getByTestId("deliverable-content").textContent).toBe("Contenu du rapport");
    await user.click(screen.getAllByRole("button", { name: "Valider le livrable" }).at(-1)!);
    await waitFor(() =>
      expect(a.reviewDeliverable).toHaveBeenCalledWith(DELIVERABLE.id, { decision: "approve" }),
    );
  });

  it("enregistre la mission comme modèle", async () => {
    const user = userEvent.setup();
    const a = actions();
    wrap(<MissionDetail mission={mission()} agents={[]} canManage actions={a} />);
    await user.click(screen.getByRole("button", { name: "Enregistrer comme modèle" }));
    const dialog = await screen.findByRole("dialog", { name: "Enregistrer comme modèle" });
    const name = within(dialog).getByLabelText("Nom du modèle");
    await user.clear(name);
    await user.type(name, "Lancement type");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(a.saveAsTemplate).toHaveBeenCalledWith({ name: "Lancement type" }));
  });

  it("affiche la discussion de la mission et propose de publier", () => {
    wrap(
      <MissionDetail
        mission={mission({
          comments: [
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              missionId: MISSION_ID,
              parentId: null,
              authorType: "user",
              authorName: "Ada PDG",
              authorAgentId: null,
              body: "Où en est-on ?",
              createdAt: iso,
            },
          ],
        })}
        agents={[]}
        canManage
        actions={actions()}
      />,
    );
    expect(screen.getByText("Où en est-on ?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publier" })).toBeTruthy();
  });

  it("masque toutes les actions sans droit de gestion", () => {
    wrap(<MissionDetail mission={mission()} agents={[]} canManage={false} actions={actions()} />);
    expect(screen.queryByRole("button", { name: "Soumettre le livrable" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Modifier" })).toBeNull();
  });

  it("n'offre aucune action sur une mission clôturée", () => {
    wrap(
      <MissionDetail
        mission={mission({ status: "completed", allowedTransitions: [] })}
        agents={[]}
        canManage
        actions={actions()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Modifier" })).toBeNull();
  });

  it("traduit les types d'événements et coche toutes les étapes d'une mission clôturée", () => {
    wrap(
      <MissionDetail
        mission={mission({
          status: "completed",
          allowedTransitions: [],
          events: [
            {
              id: 2,
              type: "closed",
              fromStatus: "validated",
              toStatus: "completed",
              progress: 100,
              note: null,
              actorType: "user",
              actorName: "Ada PDG",
              createdAt: iso,
            },
            {
              id: 1,
              type: "assigned",
              fromStatus: null,
              toStatus: null,
              progress: null,
              note: "Clara assigné (lead).",
              actorType: "user",
              actorName: "Ada PDG",
              createdAt: iso,
            },
          ],
        })}
        agents={[]}
        canManage
        actions={actions()}
      />,
    );
    expect(screen.getByText("Mission clôturée")).toBeTruthy();
    expect(screen.queryByText("closed")).toBeNull();
    expect(screen.getByText("Clara assigné (responsable).")).toBeTruthy();
    const steps = within(screen.getByRole("list", { name: "Cycle de vie" })).getAllByRole(
      "listitem",
    );
    expect(steps.every((step) => step.textContent?.startsWith("✓"))).toBe(true);
  });
});
