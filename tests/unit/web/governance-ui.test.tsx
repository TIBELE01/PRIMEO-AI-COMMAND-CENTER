// @vitest-environment jsdom
import type { Approval, ApprovalList } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalsBoard } from "../../../apps/web/src/components/approvals/approvals-board";
import { expectNoA11yViolations } from "../ui/a11y";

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

const iso = "2026-06-01T10:00:00.000Z";
const item = (over: Partial<Approval> = {}): Approval => ({
  id: "11111111-2222-4333-8444-555555555555",
  reference: "V-2026-000001",
  kind: "escalation",
  blockerKind: "ambiguous",
  status: "pending",
  title: "Quelle cible pour la campagne ?",
  summary: "Deux audiences possibles.",
  question: "B2B ou B2C ?",
  options: ["B2B", "B2C"],
  agentId: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10",
  agentName: "Clara",
  missionId: null,
  missionReference: null,
  capability: "escalation.raise",
  actionTool: null,
  level: 2,
  urgency: "normal",
  recommendation: null,
  recommendedDecision: null,
  recommendationSource: "none",
  requiredApprovals: 1,
  designatedUserId: null,
  designatedUserName: null,
  votes: [],
  executedAt: null,
  executionSummary: null,
  executionError: null,
  proposedAction: {},
  decisionComment: null,
  decidedAt: null,
  createdAt: iso,
  ...over,
});
const list = (items: Approval[]): ApprovalList => ({ items, pendingCount: items.length });
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);

describe("centre de validation", () => {
  it("affiche l'escalade avec sa question, ses options, et est accessible", async () => {
    const { container } = wrap(
      <ApprovalsBoard
        initial={list([item()])}
        canDecide
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    expect(screen.getByText("Quelle cible pour la campagne ?")).toBeTruthy();
    expect(screen.getByText(/B2B ou B2C/)).toBeTruthy();
    expect(screen.getByText(/Blocage · Situation ambiguë/)).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("répondre à une escalade envoie la décision et le commentaire, puis recharge", async () => {
    const decide = vi.fn(async () => ({
      ok: true as const,
      data: {
        status: "approved" as const,
        missionResumed: true,
        executionQueued: false,
        approvals: 1,
        required: 1,
        remaining: 0,
      },
    }));
    const refresh = vi.fn(async () => ({ ok: true as const, data: list([]) }));
    wrap(<ApprovalsBoard initial={list([item()])} canDecide actions={{ refresh, decide }} />);
    await userEvent.type(screen.getByLabelText(/Votre réponse à l'agent/), "Cible B2B.");
    await userEvent.click(screen.getByRole("button", { name: "Répondre et débloquer" }));
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith("11111111-2222-4333-8444-555555555555", {
        decision: "approved",
        comment: "Cible B2B.",
      }),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalledWith("pending"));
    expect(await screen.findByText("Rien à valider")).toBeTruthy();
  });

  it("une action à valider montre la simulation préalable et propose de demander une modification", () => {
    wrap(
      <ApprovalsBoard
        initial={list([
          item({
            kind: "action",
            blockerKind: null,
            question: null,
            options: [],
            proposedAction: { simulation: { summary: "créerait 1 mission", effects: ["M-1"] } },
          }),
        ])}
        canDecide
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    expect(screen.getByText(/Simulation préalable : créerait 1 mission/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Demander une modification" })).toBeTruthy();
  });

  it("sans droit de décision : aucun bouton d'action", () => {
    wrap(
      <ApprovalsBoard
        initial={list([item()])}
        canDecide={false}
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Refuser" })).toBeNull();
    expect(screen.getByText(/pas le droit de trancher/)).toBeTruthy();
  });

  it("un échec de décision est affiché sans perdre la demande", async () => {
    const decide = vi.fn(async () => ({
      ok: false as const,
      code: "conflict" as const,
      message: "Déjà tranchée.",
    }));
    wrap(
      <ApprovalsBoard
        initial={list([item()])}
        canDecide
        actions={{ refresh: vi.fn(), decide: decide as never }}
      />,
    );
    expect(screen.getByRole("button", { name: "Refuser" }).hasAttribute("disabled")).toBe(true);
    await userEvent.type(screen.getByLabelText(/Votre réponse à l'agent/), "Non.");
    await userEvent.click(screen.getByRole("button", { name: "Refuser" }));
    expect(await screen.findByText("Déjà tranchée.")).toBeTruthy();
    expect(screen.getByText("Quelle cible pour la campagne ?")).toBeTruthy();
  });
});

describe("Approval Center (P62–P64)", () => {
  const action = (over: Partial<Approval> = {}) =>
    item({
      kind: "action",
      blockerKind: null,
      question: null,
      options: [],
      actionTool: "create_task",
      capability: "tasks.create",
      title: "Créer une tâche",
      proposedAction: {
        tool: "create_task",
        input: { title: "Relancer les impayés" },
        simulation: { summary: "Aucun effet de bord.", effects: ["Mission créée"] },
      },
      recommendation: "Simulation préalable réussie. Je recommande d'approuver.",
      recommendedDecision: "approve",
      recommendationSource: "simulation",
      ...over,
    });

  it("montre l'urgence, le niveau, le contexte complet et la recommandation de l'agent", () => {
    wrap(
      <ApprovalsBoard
        initial={list([action({ urgency: "critical" })])}
        canDecide
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    expect(screen.getAllByText(/Urgence critique/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Niveau 2 · Validation du PDG/)).toBeTruthy();
    expect(screen.getByText("Contexte complet de l'action")).toBeTruthy();
    expect(screen.getByText(/Recommandation issue de la simulation préalable/)).toBeTruthy();
    expect(screen.getByText("Recommande d'approuver")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approuver" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Demander une modification" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refuser" })).toBeTruthy();
    expect(screen.getByText(/1 demande critique à traiter en priorité/)).toBeTruthy();
  });

  it("niveau 3 : la justification est obligatoire avant d'approuver", async () => {
    const decide = vi.fn(async () => ({
      ok: true as const,
      data: {
        status: "approved" as const,
        missionResumed: false,
        executionQueued: true,
        approvals: 1,
        required: 1,
        remaining: 0,
      },
    }));
    const refresh = vi.fn(async () => ({ ok: true as const, data: list([]) }));
    wrap(
      <ApprovalsBoard
        initial={list([action({ level: 3 })])}
        canDecide
        actions={{ refresh, decide }}
      />,
    );
    const approve = screen.getByRole("button", { name: "Approuver" });
    expect(approve.hasAttribute("disabled")).toBe(true);
    await userEvent.type(
      screen.getByLabelText(/Justification de votre décision/),
      "Budget validé.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Approuver" }));
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith("11111111-2222-4333-8444-555555555555", {
        decision: "approved",
        comment: "Budget validé.",
      }),
    );
  });

  it("double validation : progression, approbateur désigné et votes affichés", () => {
    wrap(
      <ApprovalsBoard
        initial={list([
          action({
            requiredApprovals: 2,
            designatedUserName: "Awa Directrice financière",
            votes: [
              {
                userId: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a11",
                userName: "Moussa PDG",
                decision: "approved",
                comment: "D'accord",
                decidedAt: iso,
              },
            ],
          }),
        ])}
        canDecide
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    expect(screen.getByText(/2 personnes distinctes doivent approuver/)).toBeTruthy();
    expect(screen.getByText(/l'accord de Awa Directrice financière \(désigné\)/)).toBeTruthy();
    expect(screen.getByText(/1\/2 reçue/)).toBeTruthy();
    expect(screen.getByText(/Moussa PDG a approuvé/)).toBeTruthy();
  });

  it("organise par agent émetteur à la demande", async () => {
    wrap(
      <ApprovalsBoard
        initial={list([
          action(),
          action({
            id: "11111111-2222-4333-8444-555555555556",
            agentName: "Bruno",
            agentId: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a12",
          }),
        ])}
        canDecide
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Par agent émetteur" }));
    expect(screen.getByRole("region", { name: "Clara" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Bruno" })).toBeTruthy();
  });

  it("après décision : suite donnée (exécution réussie ou en échec)", () => {
    wrap(
      <ApprovalsBoard
        initial={list([
          action({
            id: "11111111-2222-4333-8444-555555555557",
            status: "executed",
            decidedAt: iso,
            executedAt: iso,
            executionSummary: "Créer une tâche : exécutée après approbation.",
          }),
          action({
            id: "11111111-2222-4333-8444-555555555558",
            status: "approved",
            decidedAt: iso,
            executionError: "Service indisponible.",
          }),
        ])}
        canDecide
        actions={{ refresh: vi.fn(), decide: vi.fn() }}
      />,
    );
    expect(screen.getByText(/exécutée après approbation/)).toBeTruthy();
    expect(screen.getByText(/Exécution en échec : Service indisponible/)).toBeTruthy();
  });
});
