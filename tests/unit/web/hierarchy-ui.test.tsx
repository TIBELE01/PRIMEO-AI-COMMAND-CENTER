// @vitest-environment jsdom
import type { Agent, OrgChart, OrgNode } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamPanel } from "../../../apps/web/src/components/agents/team-panel";
import {
  buildOrgTree,
  OrgChartView,
} from "../../../apps/web/src/components/organization/org-chart";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
afterEach(cleanup);

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const node = (n: number, over: Partial<OrgNode>): OrgNode => ({
  id: id(n),
  name: `Agent ${n}`,
  title: "Fonction",
  kind: "director",
  status: "active",
  departmentName: "Direction",
  supervisorId: null,
  availability: "available",
  openTasks: 0,
  completedTasks: 0,
  ...over,
});

const chart: OrgChart = {
  generalDirectorId: id(1),
  items: [
    node(1, { name: "Sophie DG", title: "Directrice générale IA" }),
    node(2, { name: "Hugo RH", title: "Directeur RH IA" }),
    node(3, { name: "Léa Finance", title: "Directrice financière IA" }),
    node(4, {
      name: "Paul Recrutement",
      kind: "specialist",
      supervisorId: id(2),
      availability: "busy",
      openTasks: 2,
    }),
    node(5, { name: "Nina Paie", kind: "specialist", supervisorId: id(2) }),
  ],
};

const task = {
  id: id(90),
  reference: "M-2027-000090",
  title: "Trier les candidatures",
  level: 3 as const,
  status: "completed" as const,
  progress: 100,
  role: "lead",
  resultSummary: "Dix candidatures retenues.",
  result: { retenues: 10 },
  parentReference: "M-2027-000080",
  assignedBy: "Hugo RH",
  createdAt: "2027-01-02T10:00:00.000Z",
  completedAt: "2027-01-03T10:00:00.000Z",
};
const loadTasks = vi.fn(async () => ({ ok: true as const, data: { items: [task] } }));

describe("organigramme", () => {
  it("assemble DG → directeurs → sous-agents", () => {
    const tree = buildOrgTree(chart);
    expect(tree).toHaveLength(1);
    expect(tree[0]!.role).toBe("dg");
    expect(tree[0]!.children.map((c) => c.node.name)).toEqual(["Hugo RH", "Léa Finance"]);
    expect(tree[0]!.children[0]!.children.map((c) => c.node.name)).toEqual([
      "Paul Recrutement",
      "Nina Paie",
    ]);
  });

  it("sans DG, les directeurs sont au premier niveau", () => {
    const tree = buildOrgTree({ ...chart, generalDirectorId: null });
    expect(tree.map((t) => t.node.name)).toEqual(["Sophie DG", "Hugo RH", "Léa Finance"]);
  });

  it("affiche les rôles, la disponibilité et ouvre les tâches et résultats d'un sous-agent", async () => {
    const user = userEvent.setup();
    render(<OrgChartView chart={chart} loadTasks={loadTasks} />);
    expect(screen.getByText("Directeur Général")).toBeTruthy();
    expect(screen.getAllByText("Sous-agent")).toHaveLength(2);
    expect(screen.getByText("En cours de tâche")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Paul Recrutement/ }));
    expect(await screen.findByText("Trier les candidatures")).toBeTruthy();
    expect(loadTasks).toHaveBeenCalledWith(id(4));
    await user.click(screen.getByRole("button", { name: "Voir le résultat remis" }));
    expect(screen.getByText("Dix candidatures retenues.")).toBeTruthy();
  });

  it("replie l'équipe d'un directeur", async () => {
    const user = userEvent.setup();
    render(<OrgChartView chart={chart} loadTasks={loadTasks} />);
    expect(screen.getByText("Paul Recrutement")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Replier l'équipe de Hugo RH" }));
    expect(screen.queryByText("Paul Recrutement")).toBeNull();
  });
});

const director = {
  id: id(2),
  departmentId: id(70),
  displayName: "Hugo RH",
  departmentName: "RH",
} as Agent;

describe("Mon Équipe", () => {
  const wrap = (ui: ReactNode) => render(<ToastProvider>{ui}</ToastProvider>);

  it("liste les sous-agents du directeur et affiche leurs tâches au clic", async () => {
    const user = userEvent.setup();
    wrap(
      <TeamPanel
        director={director}
        members={chart.items.filter((n) => n.supervisorId === id(2))}
        canManage
        actions={{ loadTasks }}
      />,
    );
    expect(screen.getByText("Paul Recrutement")).toBeTruthy();
    expect(screen.getByText("Nina Paie")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Paul Recrutement/ }));
    expect(await screen.findByText("Trier les candidatures")).toBeTruthy();
  });

  it("crée un sous-agent rattaché au directeur, dans sa direction", async () => {
    const user = userEvent.setup();
    const create = vi.fn(async (input: { displayName: string; title: string }) => ({
      ok: true as const,
      data: {
        id: id(99),
        displayName: input.displayName,
        title: input.title,
        kind: "specialist",
        status: "active",
        departmentId: id(70),
        departmentName: "RH",
        supervisorAgentId: id(2),
      } as Agent,
    }));
    wrap(<TeamPanel director={director} members={[]} canManage actions={{ loadTasks, create }} />);
    await user.click(screen.getByRole("button", { name: "Ajouter un sous-agent" }));
    await user.type(screen.getByLabelText(/^Nom/), "Marc Paie");
    await user.type(screen.getByLabelText(/^Fonction précise/), "Gestionnaire de paie");
    await user.type(
      screen.getByLabelText(/^Instructions/),
      "Prépare les bulletins de paie du mois.",
    );
    await user.click(screen.getByRole("button", { name: "Créer le sous-agent" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({
      kind: "specialist",
      departmentId: id(70),
      supervisorAgentId: id(2),
      displayName: "Marc Paie",
      status: "active",
    });
    expect(await screen.findByText("Marc Paie")).toBeTruthy();
  });

  it("sans droit de gestion, pas de bouton d'ajout ; sans organigramme, message", () => {
    const { unmount } = wrap(
      <TeamPanel director={director} members={[]} canManage={false} actions={{ loadTasks }} />,
    );
    expect(screen.queryByRole("button", { name: "Ajouter un sous-agent" })).toBeNull();
    expect(screen.getByText("Aucun sous-agent")).toBeTruthy();
    unmount();
    wrap(<TeamPanel director={director} members={null} canManage actions={{ loadTasks }} />);
    expect(within(document.body).getByText("Équipe non disponible")).toBeTruthy();
  });
});
