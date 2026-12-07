// @vitest-environment jsdom
import type { AgentSummary } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DirectorsList,
  filterAgents,
  sortAgents,
} from "../../../apps/web/src/components/agents/directors-list";
import { expectNoA11yViolations } from "../ui/a11y";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

const DEPT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEPT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const departments = [
  { id: DEPT_A, slug: "commercial", name: "Direction commerciale", description: null },
  { id: DEPT_B, slug: "finance", name: "Direction financière", description: null },
];

let n = 0;
function agent(
  overrides: Partial<AgentSummary> & { cost?: number; missions?: number },
): AgentSummary {
  n += 1;
  const { cost = 0, missions = 0, ...rest } = overrides;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    slug: `agent-${n}`,
    kind: "director",
    status: "active",
    displayName: `Agent ${n}`,
    title: "Fonction",
    personality: null,
    responsibilities: [],
    departmentId: DEPT_A,
    departmentName: "Direction commerciale",
    supervisorAgentId: null,
    modelProvider: "anthropic",
    modelName: "claude-sonnet-5-5",
    autonomyLevel: 2,
    maxDelegationDepth: 2,
    monthlyBudgetUsd: null,
    configVersion: 1,
    createdAt: "2027-01-01T00:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
    indicators: {
      activeMissions: missions,
      completed30d: 4,
      failed30d: 1,
      costMonthUsd: cost,
      memoryEntries: 0,
      objectivesActive: 2,
      lastActivityAt: null,
    },
    ...rest,
  };
}

const lea = agent({
  displayName: "Léa Marchand",
  title: "Directrice commerciale IA",
  missions: 3,
  cost: 12.5,
});
const hugo = agent({
  displayName: "Hugo Bernard",
  title: "Directeur financier IA",
  departmentId: DEPT_B,
  departmentName: "Direction financière",
  status: "paused",
  cost: 40,
});
const old = agent({ displayName: "Ancien Directeur", status: "retired" });
const sub = agent({
  displayName: "Assistante prospection",
  kind: "specialist",
  title: "Prospection",
});
const all = [lea, hugo, old, sub];

const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
const actions = () => ({ setStatus: vi.fn(async () => ({ ok: true as const, data: null })) });

describe("filtrage et tri (fonctions pures)", () => {
  const base = { query: "", status: "visible" as const, kind: "all" as const, departmentId: "" };
  it("masque les retirés par défaut et filtre par type, direction et statut", () => {
    expect(filterAgents(all, base).map((a) => a.id)).toEqual([lea.id, hugo.id, sub.id]);
    expect(filterAgents(all, { ...base, status: "retired" })).toEqual([old]);
    expect(filterAgents(all, { ...base, kind: "specialist" })).toEqual([sub]);
    expect(filterAgents(all, { ...base, departmentId: DEPT_B })).toEqual([hugo]);
    expect(filterAgents(all, { ...base, status: "paused" })).toEqual([hugo]);
  });
  it("cherche sans tenir compte des accents ni de la casse, dans nom, fonction et direction", () => {
    expect(filterAgents(all, { ...base, query: "lea" })).toEqual([lea]);
    expect(filterAgents(all, { ...base, query: "FINANCIER" })).toEqual([hugo]);
    expect(
      filterAgents(all, { ...base, query: "direction commerciale" }).map((a) => a.id),
    ).toContain(lea.id);
    expect(filterAgents(all, { ...base, query: "zzz" })).toEqual([]);
  });
  it("trie par nom, coût et missions", () => {
    expect(sortAgents(all, "name")[0]!.displayName).toBe("Ancien Directeur");
    expect(sortAgents(all, "cost")[0]).toBe(hugo);
    expect(sortAgents(all, "missions")[0]).toBe(lea);
  });
});

describe("liste des directeurs", () => {
  it("affiche les directeurs actifs et en pause, avec leurs indicateurs (au clic sur « Détails »), sans retirés ni sous-agents", async () => {
    const user = userEvent.setup();
    wrap(
      <DirectorsList initialAgents={all} departments={departments} canManage actions={actions()} />,
    );
    expect(screen.getByRole("article", { name: "Léa Marchand" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Hugo Bernard" })).toBeTruthy();
    expect(screen.queryByText("Ancien Directeur")).toBeNull();
    expect(screen.queryByText("Assistante prospection")).toBeNull();
    const card = within(screen.getByRole("article", { name: "Léa Marchand" }));
    expect(card.getByText("Actif")).toBeTruthy();
    expect(card.getByText("Directrice commerciale IA")).toBeTruthy();
    expect(card.queryByText("Terminées 30 j")).toBeNull();
    await user.click(card.getByRole("button", { name: "Détails" }));
    expect(card.getByText("En cours").nextSibling?.textContent).toBe("3");
    expect(screen.getByText("2 résultats")).toBeTruthy();
  });

  it("filtre en direct par recherche puis réinitialise", async () => {
    const user = userEvent.setup();
    wrap(
      <DirectorsList initialAgents={all} departments={departments} canManage actions={actions()} />,
    );
    await user.type(screen.getByRole("searchbox", { name: /rechercher/i }), "financ");
    expect(screen.queryByRole("article", { name: "Léa Marchand" })).toBeNull();
    expect(screen.getByRole("article", { name: "Hugo Bernard" })).toBeTruthy();
    await user.clear(screen.getByRole("searchbox", { name: /rechercher/i }));
    await user.type(screen.getByRole("searchbox", { name: /rechercher/i }), "introuvable");
    expect(screen.getByText("Aucun résultat")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Réinitialiser les filtres" }));
    expect(screen.getByRole("article", { name: "Léa Marchand" })).toBeTruthy();
  });

  it("filtre par type et statut", async () => {
    const user = userEvent.setup();
    wrap(
      <DirectorsList initialAgents={all} departments={departments} canManage actions={actions()} />,
    );
    await user.click(screen.getByRole("button", { name: "Sous-agents" }));
    expect(screen.getByRole("article", { name: "Assistante prospection" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Tous" }));
    await user.selectOptions(screen.getByLabelText("Statut"), "retired");
    expect(screen.getByRole("article", { name: "Ancien Directeur" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Léa Marchand" })).toBeNull();
  });

  it("met un directeur en pause et le reprend via les actions rapides", async () => {
    const user = userEvent.setup();
    const handlers = actions();
    wrap(
      <DirectorsList initialAgents={all} departments={departments} canManage actions={handlers} />,
    );
    const card = within(screen.getByRole("article", { name: "Léa Marchand" }));
    await user.click(card.getByRole("button", { name: "Mettre en pause" }));
    expect(handlers.setStatus).toHaveBeenCalledWith(lea.id, "paused");
    await waitFor(() => expect(card.getByText("En pause")).toBeTruthy());
    await user.click(card.getByRole("button", { name: "Reprendre" }));
    expect(handlers.setStatus).toHaveBeenLastCalledWith(lea.id, "active");
  });

  it("affiche l'erreur d'une action refusée sans modifier le statut", async () => {
    const user = userEvent.setup();
    const handlers = {
      setStatus: vi.fn(async () => ({ ok: false as const, message: "Action refusée." })),
    };
    wrap(
      <DirectorsList initialAgents={all} departments={departments} canManage actions={handlers} />,
    );
    const card = within(screen.getByRole("article", { name: "Léa Marchand" }));
    await user.click(card.getByRole("button", { name: "Mettre en pause" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Action refusée.");
    expect(card.getByText("Actif")).toBeTruthy();
  });

  it("sans droit de gestion : pas d'actions rapides", () => {
    wrap(
      <DirectorsList
        initialAgents={all}
        departments={departments}
        canManage={false}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Mettre en pause" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reprendre" })).toBeNull();
    expect(screen.getAllByRole("link", { name: /ouvrir la fiche/i })).toHaveLength(2);
  });

  it("état vide quand aucun agent n'existe, avec invitation à créer", () => {
    wrap(
      <DirectorsList initialAgents={[]} departments={departments} canManage actions={actions()} />,
    );
    expect(screen.getByText("Aucun directeur pour l'instant")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Créer un directeur" }).getAttribute("href")).toBe(
      "/directors/new",
    );
  });

  it("n'a pas de violation d'accessibilité", async () => {
    const { container } = wrap(
      <DirectorsList initialAgents={all} departments={departments} canManage actions={actions()} />,
    );
    await expectNoA11yViolations(container);
  });
});
