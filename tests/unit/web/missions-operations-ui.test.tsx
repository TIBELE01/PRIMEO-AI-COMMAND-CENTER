// @vitest-environment jsdom
import type {
  DeliveryList,
  MissionAnalytics,
  MissionSchedule,
  MissionTemplate,
  MissionThreadComment,
} from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnalyticsDashboard,
  MissionKpis,
} from "../../../apps/web/src/components/missions/analytics-dashboard";
import { DeliveriesBoard } from "../../../apps/web/src/components/missions/deliveries-board";
import { SubmitDeliverableModal } from "../../../apps/web/src/components/missions/deliverable-forms";
import { DiscussionPanel } from "../../../apps/web/src/components/missions/discussion-panel";
import { MissionSubnav } from "../../../apps/web/src/components/missions/mission-subnav";
import { SchedulesBoard } from "../../../apps/web/src/components/missions/schedules-board";
import { TemplatesCatalogue } from "../../../apps/web/src/components/missions/templates-catalogue";
import { expectNoA11yViolations } from "../ui/a11y";

const { push, refresh, pathname } = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  pathname: { value: "/missions/validation" },
}));
vi.mock("../../../apps/web/node_modules/next/navigation.js", () => ({
  useRouter: () => ({ push, refresh }),
  usePathname: () => pathname.value,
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
});
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const fail = (message: string) => Promise.resolve({ ok: false as const, message });

const ID = "11111111-2222-4333-8444-555555555555";
const DELIV = "22222222-3333-4444-8555-666666666666";
const AGENT = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const iso = "2026-06-01T10:00:00.000Z";

const deliveries = (status: "submitted" | "approved" = "submitted"): DeliveryList => ({
  pendingCount: status === "submitted" ? 1 : 0,
  items: [
    {
      deliverable: {
        id: DELIV,
        missionId: ID,
        version: 2,
        kind: "analysis",
        title: "Analyse du marché",
        content: "Le marché progresse de 12 %.",
        status,
        authorName: "Clara Finance",
        submittedByName: "Ada PDG",
        reviewNote: null,
        reviewedByName: null,
        reviewedAt: status === "approved" ? iso : null,
        createdAt: iso,
      },
      mission: {
        id: ID,
        reference: "MIS-0001",
        title: "Étude de marché",
        status: status === "submitted" ? "awaiting_approval" : "validated",
        priority: "high",
        dueAt: "2999-01-01T00:00:00.000Z",
        leadName: "Clara Finance",
      },
    },
  ],
});

describe("espace de validation", () => {
  it("présente le livrable avec sa mission et permet de valider", async () => {
    const review = vi.fn(() => ok(null));
    const user = userEvent.setup();
    const { container } = wrap(
      <DeliveriesBoard list={deliveries()} filter="pending" canManage review={review} />,
    );
    expect(screen.getByRole("link", { name: "Étude de marché" }).getAttribute("href")).toBe(
      `/missions/${ID}`,
    );
    expect(screen.getByText("Analyse du marché")).toBeTruthy();
    expect(screen.getByText("v2")).toBeTruthy();
    expect(screen.getByTestId("deliverable-content").textContent).toContain("progresse de 12 %");
    expect(
      screen.getByRole("tab", { name: /À examiner \(1\)/ }).getAttribute("aria-selected"),
    ).toBe("true");
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole("button", { name: "Valider le livrable" }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(DELIV, ID, { decision: "approve" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("exige un motif pour une reprise", async () => {
    const review = vi.fn(() => ok(null));
    const user = userEvent.setup();
    wrap(<DeliveriesBoard list={deliveries()} filter="pending" canManage review={review} />);
    await user.click(screen.getByRole("button", { name: "Demander une reprise" }));
    const send = screen.getByRole("button", { name: "Envoyer la demande de reprise" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText("Ce qui doit être repris"), "Ajouter le budget");
    await user.click(send);
    await waitFor(() =>
      expect(review).toHaveBeenCalledWith(DELIV, ID, {
        decision: "revise",
        note: "Ajouter le budget",
      }),
    );
  });

  it("affiche l'erreur renvoyée par la base", async () => {
    const user = userEvent.setup();
    wrap(
      <DeliveriesBoard
        list={deliveries()}
        filter="pending"
        canManage
        review={() => fail("Ce livrable a déjà été examiné.")}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Valider le livrable" }));
    expect(await screen.findByText("Ce livrable a déjà été examiné.")).toBeTruthy();
  });

  it("sans droit de gestion, pas de boutons de décision ; livrable examiné sans décision", () => {
    const review = vi.fn(() => ok(null));
    const { rerender } = wrap(
      <DeliveriesBoard list={deliveries()} filter="pending" canManage={false} review={review} />,
    );
    expect(screen.queryByRole("button", { name: "Valider le livrable" })).toBeNull();
    rerender(
      <ToastProvider>
        <DeliveriesBoard list={deliveries("approved")} filter="all" canManage review={review} />
      </ToastProvider>,
    );
    expect(screen.queryByRole("button", { name: "Valider le livrable" })).toBeNull();
    expect(screen.getAllByText("Validé").length).toBeGreaterThan(0);
  });

  it("état vide explicite", () => {
    wrap(
      <DeliveriesBoard
        list={{ items: [], pendingCount: 0 }}
        filter="pending"
        canManage
        review={() => ok(null)}
      />,
    );
    expect(screen.getByText("Aucun livrable à examiner")).toBeTruthy();
  });
});

describe("remise d'un livrable", () => {
  it("envoie le type, le contenu et l'agent auteur", async () => {
    const submit = vi.fn(() => ok({ id: DELIV }));
    const onClose = vi.fn();
    const user = userEvent.setup();
    wrap(
      <SubmitDeliverableModal
        open
        onClose={onClose}
        assignees={[{ agentId: AGENT, displayName: "Clara Finance" }]}
        submit={submit}
        expected="Un rapport de 5 pages"
      />,
    );
    expect(screen.getByText(/Un rapport de 5 pages/)).toBeTruthy();
    const send = screen.getByRole("button", { name: "Remettre pour validation" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(screen.getByLabelText("Type de livrable"), "action_plan");
    await user.selectOptions(screen.getByLabelText("Remis au nom de"), AGENT);
    await user.type(screen.getByLabelText("Titre"), "Plan T3");
    await user.type(screen.getByLabelText("Contenu"), "Étape 1");
    await user.click(send);
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({
        kind: "action_plan",
        title: "Plan T3",
        content: "Étape 1",
        summary: null,
        agentId: AGENT,
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

const c = (
  id: string,
  parentId: string | null,
  body: string,
  extra: Partial<MissionThreadComment> = {},
): MissionThreadComment => ({
  id,
  missionId: ID,
  parentId,
  authorType: "user",
  authorName: "Ada PDG",
  authorAgentId: null,
  body,
  createdAt: iso,
  ...extra,
});
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("fils de discussion", () => {
  const assignees = [
    {
      agentId: AGENT,
      displayName: "Clara Finance",
      title: "Directrice financière",
      role: "lead" as const,
    },
  ];

  it("affiche les fils, les réponses sous leur message et le badge des agents", () => {
    const { container } = wrap(
      <DiscussionPanel
        comments={[
          c(A, null, "Où en est-on ?"),
          c(B, A, "Presque fini.", {
            authorType: "agent",
            authorName: "Clara Finance",
            authorAgentId: AGENT,
          }),
        ]}
        assignees={assignees}
        canManage
        actions={{ post: () => ok({ id: A }), remove: () => ok(null) }}
      />,
    );
    const threads = screen.getByRole("list", { name: "Fils de discussion" });
    expect(within(threads).getByText("Où en est-on ?")).toBeTruthy();
    expect(within(threads).getByText("Presque fini.")).toBeTruthy();
    expect(within(threads).getByText("Directeur IA")).toBeTruthy();
    return expectNoA11yViolations(container);
  });

  it("publie un message, répond à un fil et publie au nom d'un agent", async () => {
    const post = vi.fn(() => ok({ id: A }));
    const user = userEvent.setup();
    wrap(
      <DiscussionPanel
        comments={[c(A, null, "Où en est-on ?")]}
        assignees={assignees}
        canManage
        actions={{ post, remove: () => ok(null) }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Répondre" }));
    const boxes = screen.getAllByLabelText(/Votre réponse|Nouveau message/);
    expect(boxes).toHaveLength(2);
    await user.type(screen.getByLabelText("Votre réponse"), "Merci");
    await user.click(screen.getAllByRole("button", { name: "Répondre" }).at(-1)!);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith({ body: "Merci", parentId: A, agentId: null }),
    );

    await user.type(screen.getByLabelText("Nouveau message"), "Point d'étape");
    const selects = screen.getAllByLabelText("Publier en tant que");
    await user.selectOptions(selects.at(-1)!, AGENT);
    await user.click(screen.getByRole("button", { name: "Publier" }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith({
        body: "Point d'étape",
        parentId: null,
        agentId: AGENT,
      }),
    );
  });

  it("supprime un message ; sans droit, lecture seule", async () => {
    const remove = vi.fn(() => ok(null));
    const user = userEvent.setup();
    const { rerender } = wrap(
      <DiscussionPanel
        comments={[c(A, null, "À supprimer")]}
        assignees={assignees}
        canManage
        actions={{ post: () => ok({ id: A }), remove }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(A));
    rerender(
      <ToastProvider>
        <DiscussionPanel
          comments={[c(A, null, "Lecture")]}
          assignees={assignees}
          canManage={false}
          actions={{ post: () => ok({ id: A }), remove }}
        />
      </ToastProvider>,
    );
    expect(screen.queryByRole("button", { name: "Publier" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Supprimer" })).toBeNull();
  });
});

const template = (over: Partial<MissionTemplate> = {}): MissionTemplate => ({
  id: ID,
  name: "Revue hebdo",
  description: "Chaque semaine",
  departmentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  departmentName: "Finance",
  title: "Revue des ventes",
  missionDescription: null,
  objective: null,
  deliverable: "Tableau de bord",
  priority: "high",
  dueOffsetDays: 7,
  assignments: [{ agentId: AGENT, role: "lead", displayName: "Clara Finance", title: "CFO" }],
  createdAt: iso,
  updatedAt: iso,
  ...over,
});
const pickerAgents = [
  { id: AGENT, displayName: "Clara Finance", title: "CFO", departmentName: "Finance" },
];
const departments = [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", name: "Finance" }];

describe("catalogue des modèles", () => {
  const actions = () => ({
    create: vi.fn(() => ok(template())),
    update: vi.fn(() => ok(template())),
    remove: vi.fn(() => ok(null)),
    launch: vi.fn(() => ok({ id: ID })),
  });

  it("classe les modèles par direction", () => {
    const { container } = wrap(
      <TemplatesCatalogue
        templates={[
          template(),
          template({ id: A, name: "Sans classement", departmentId: null, departmentName: null }),
        ]}
        agents={pickerAgents}
        departments={departments}
        canManage
        actions={actions()}
      />,
    );
    const finance = screen.getByRole("region", { name: "Direction Finance" });
    expect(within(finance).getByText("Revue hebdo")).toBeTruthy();
    expect(within(finance).getByText("Échéance : +7 j")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Direction Sans direction" })).getByText(
        "Sans classement",
      ),
    ).toBeTruthy();
    return expectNoA11yViolations(container);
  });

  it("relance une mission depuis un modèle et ouvre la mission créée", async () => {
    const a = actions();
    const user = userEvent.setup();
    wrap(
      <TemplatesCatalogue
        templates={[template()]}
        agents={pickerAgents}
        departments={departments}
        canManage
        actions={a}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Lancer une mission" }));
    await user.click(screen.getByRole("button", { name: "Créer la mission" }));
    await waitFor(() => expect(a.launch).toHaveBeenCalledWith(ID, null));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/missions/${ID}`));
  });

  it("modifie un modèle existant et le supprime après confirmation", async () => {
    const a = actions();
    const user = userEvent.setup();
    wrap(
      <TemplatesCatalogue
        templates={[template()]}
        agents={pickerAgents}
        departments={departments}
        canManage
        actions={a}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Modifier" }));
    const name = screen.getByLabelText("Nom du modèle");
    await user.clear(name);
    await user.type(name, "Revue hebdo v2");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(a.update).toHaveBeenCalled());
    const [id, input] = a.update.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(id).toBe(ID);
    expect(input).toMatchObject({
      name: "Revue hebdo v2",
      priority: "high",
      dueOffsetDays: 7,
      assignments: [{ agentId: AGENT, role: "lead" }],
    });

    await user.click(screen.getByRole("button", { name: "Supprimer" }));
    await user.click(
      within(screen.getByRole("dialog", { name: /Supprimer ce modèle/ })).getByRole("button", {
        name: "Supprimer",
      }),
    );
    await waitFor(() => expect(a.remove).toHaveBeenCalledWith(ID));
  });

  it("crée un modèle ; recherche ; sans droit pas d'actions", async () => {
    const a = actions();
    const user = userEvent.setup();
    const { rerender } = wrap(
      <TemplatesCatalogue
        templates={[template(), template({ id: A, name: "Audit juridique", title: "Audit" })]}
        agents={pickerAgents}
        departments={departments}
        canManage
        actions={a}
      />,
    );
    await user.type(screen.getByLabelText("Rechercher un modèle"), "audit");
    expect(screen.queryByText("Revue hebdo")).toBeNull();
    expect(screen.getByText("Audit juridique")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Nouveau modèle" }));
    await user.type(screen.getByLabelText("Nom du modèle"), "Nouveau");
    await user.type(screen.getByLabelText("Titre de la mission créée"), "Titre");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(a.create).toHaveBeenCalled());
    expect(a.create.mock.calls[0]).toMatchObject([
      { name: "Nouveau", title: "Titre", priority: "normal", assignments: [] },
    ]);

    rerender(
      <ToastProvider>
        <TemplatesCatalogue
          templates={[template()]}
          agents={pickerAgents}
          departments={departments}
          canManage={false}
          actions={a}
        />
      </ToastProvider>,
    );
    expect(screen.queryByRole("button", { name: "Lancer une mission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Nouveau modèle" })).toBeNull();
  });

  it("état vide", () => {
    wrap(
      <TemplatesCatalogue
        templates={[]}
        agents={pickerAgents}
        departments={departments}
        canManage
        actions={actions()}
      />,
    );
    expect(screen.getByText("Aucun modèle de mission")).toBeTruthy();
  });
});

const schedule = (over: Partial<MissionSchedule> = {}): MissionSchedule => ({
  id: ID,
  name: "Revue du lundi",
  templateId: ID,
  templateName: "Revue hebdo",
  frequency: "weekly",
  weekday: 1,
  monthDay: null,
  runTime: "08:00",
  timezone: "Europe/Paris",
  isEnabled: true,
  nextRunAt: "2999-01-04T07:00:00.000Z",
  lastRunAt: iso,
  occurrences: 3,
  description: "Chaque lundi à 08:00",
  createdAt: iso,
  ...over,
});

describe("missions récurrentes", () => {
  const actions = () => ({
    save: vi.fn(() => ok({ id: ID })),
    setEnabled: vi.fn(() => ok(null)),
    remove: vi.fn(() => ok(null)),
  });

  it("liste les récurrences, leur calendrier et les occurrences créées", () => {
    const { container } = wrap(
      <SchedulesBoard
        schedules={[schedule(), schedule({ id: A, name: "Suspendue", isEnabled: false })]}
        templates={[template()]}
        canManage
        createdNow={2}
        actions={actions()}
      />,
    );
    expect(screen.getAllByText("Chaque lundi à 08:00").length).toBe(2);
    expect(screen.getAllByText(/3 occurrences créées/).length).toBe(2);
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("Suspendue", { selector: "span" })).toBeTruthy();
    expect(screen.getByText(/2 missions récurrentes viennent d'être créées/)).toBeTruthy();
    return expectNoA11yViolations(container);
  });

  it("crée une récurrence mensuelle et suspend/supprime une existante", async () => {
    const a = actions();
    const user = userEvent.setup();
    wrap(
      <SchedulesBoard
        schedules={[schedule()]}
        templates={[template()]}
        canManage
        createdNow={0}
        actions={a}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Nouvelle récurrence" }));
    await user.type(screen.getByLabelText("Nom de la récurrence"), "Bilan mensuel");
    await user.selectOptions(screen.getByLabelText("Fréquence"), "monthly");
    await user.selectOptions(screen.getByLabelText("Jour du mois"), "15");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(a.save).toHaveBeenCalledWith(null, {
        name: "Bilan mensuel",
        templateId: ID,
        frequency: "monthly",
        weekday: null,
        monthDay: 15,
        runTime: "08:00",
        timezone: "Europe/Paris",
      }),
    );

    await user.click(screen.getByRole("button", { name: "Suspendre" }));
    await waitFor(() => expect(a.setEnabled).toHaveBeenCalledWith(ID, false));

    await user.click(screen.getByRole("button", { name: "Supprimer" }));
    await user.click(
      within(screen.getByRole("dialog", { name: /Supprimer cette récurrence/ })).getByRole(
        "button",
        { name: "Supprimer" },
      ),
    );
    await waitFor(() => expect(a.remove).toHaveBeenCalledWith(ID));
  });

  it("sans modèle, invite à en créer un ; état vide", () => {
    wrap(
      <SchedulesBoard schedules={[]} templates={[]} canManage createdNow={0} actions={actions()} />,
    );
    expect(
      (screen.getByRole("button", { name: "Nouvelle récurrence" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByRole("link", { name: /créez d'abord un modèle/ })).toBeTruthy();
    expect(screen.getByText("Aucune mission récurrente")).toBeTruthy();
  });
});

const analytics = (over: Partial<MissionAnalytics> = {}): MissionAnalytics => ({
  from: iso,
  to: "2026-08-30T10:00:00.000Z",
  bucket: "week",
  total: 12,
  byStatus: { completed: 5, in_progress: 4, blocked: 2, draft: 1 },
  byPriority: { high: 12 },
  completed: 5,
  blocked: 2,
  late: 3,
  dueTracked: 4,
  onTime: 3,
  onTimeRate: 75,
  avgProcessingHours: 52,
  byDirector: [
    {
      agentId: AGENT,
      name: "Clara Finance",
      title: "CFO",
      total: 8,
      completed: 4,
      blocked: 1,
      late: 2,
      avgProcessingHours: 30,
    },
  ],
  byPeriod: [
    { start: iso, created: 6, completed: 2 },
    { start: "2026-06-08T00:00:00.000Z", created: 6, completed: 3 },
  ],
  lateMissions: [
    { id: ID, reference: "MIS-0007", title: "Audit en retard", status: "in_progress", dueAt: iso },
  ],
  blockedMissions: [
    { id: A, reference: "MIS-0008", title: "Mission bloquée", status: "blocked", dueAt: null },
  ],
  ...over,
});

describe("analytique des missions", () => {
  it("affiche les indicateurs clés", () => {
    wrap(<MissionKpis analytics={analytics()} />);
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("75 %")).toBeTruthy();
    expect(screen.getByText("3 sur 4 clôturées dans les temps")).toBeTruthy();
    expect(screen.getByText("2 j 4 h")).toBeTruthy();
    expect(screen.getByText("3 / 2")).toBeTruthy();
  });

  it("sans mission clôturée à échéance, le taux n'est pas inventé", () => {
    wrap(
      <MissionKpis
        analytics={analytics({
          onTimeRate: null,
          dueTracked: 0,
          onTime: 0,
          avgProcessingHours: null,
        })}
      />,
    );
    expect(screen.getByText("Aucune mission clôturée avec échéance")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("détaille statuts, directeurs, périodes, retards et blocages", () => {
    const { container } = wrap(<AnalyticsDashboard analytics={analytics()} days={90} />);
    expect(screen.getByText("Missions par statut")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clara Finance" }).getAttribute("href")).toBe(
      `/directors/${AGENT}`,
    );
    expect(screen.getByRole("link", { name: "Audit en retard" }).getAttribute("href")).toBe(
      `/missions/${ID}`,
    );
    expect(screen.getByRole("link", { name: "Mission bloquée" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "90 derniers jours" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(screen.getByRole("link", { name: "30 derniers jours" }).getAttribute("href")).toBe(
      "/missions/analytics?days=30&bucket=week",
    );
    expect(screen.getByRole("link", { name: "Par mois" }).getAttribute("href")).toBe(
      "/missions/analytics?days=90&bucket=month",
    );
    return expectNoA11yViolations(container);
  });

  it("période sans mission : état vide", () => {
    wrap(
      <AnalyticsDashboard
        analytics={analytics({
          total: 0,
          byStatus: {},
          byDirector: [],
          byPeriod: [],
          completed: 0,
          late: 0,
          blocked: 0,
        })}
        days={30}
      />,
    );
    expect(screen.getByText("Aucune mission sur cette période")).toBeTruthy();
  });
});

describe("navigation du module", () => {
  it("marque l'espace courant et affiche les livrables à examiner", () => {
    pathname.value = "/missions/validation";
    const { rerender } = render(<MissionSubnav pendingDeliveries={3} />);
    expect(screen.getByRole("link", { name: /Validation/ }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("link", { name: /Missions$/ }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByText("3")).toBeTruthy();
    pathname.value = `/missions/${ID}`;
    rerender(<MissionSubnav />);
    expect(screen.getByRole("link", { name: "Missions" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.queryByText("3")).toBeNull();
  });
});
