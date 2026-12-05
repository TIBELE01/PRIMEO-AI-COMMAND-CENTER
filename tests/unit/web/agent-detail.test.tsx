// @vitest-environment jsdom
import type { Agent, AgentTool, Capability, MemoryEntry, Objective } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AgentDetail,
  type AgentDetailActions,
  type AgentDetailProps,
} from "../../../apps/web/src/components/agents/agent-detail";
import {
  buildProfilePatch,
  parseLines,
} from "../../../apps/web/src/components/agents/agent-profile-form";
import { expectNoA11yViolations } from "../ui/a11y";

const onDeleted = vi.fn();

// jsdom ne gère pas encore l'élément <dialog> : on simule showModal() et close().
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
afterEach(() => {
  cleanup();
  onDeleted.mockClear();
});

const ID = "11111111-1111-4111-8111-111111111111";
const CAP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const baseAgent: Agent = {
  id: ID,
  slug: "lea-marchand",
  kind: "director",
  status: "active",
  displayName: "Léa Marchand",
  title: "Directrice commerciale IA",
  personality: "Directe et chaleureuse.",
  systemInstructions: "Tu pilotes la direction commerciale et rends compte au PDG.",
  responsibilities: ["Prospection", "Pipeline"],
  departmentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  departmentName: "Direction commerciale",
  supervisorAgentId: null,
  modelProvider: "anthropic",
  modelName: "claude-sonnet-5-5",
  autonomyLevel: 2,
  maxDelegationDepth: 2,
  monthlyBudgetUsd: null,
  configVersion: 3,
  createdAt: "2027-01-01T10:00:00.000Z",
  updatedAt: "2027-01-02T10:00:00.000Z",
};
const capability = (id: string, name: string): Capability => ({
  id,
  slug: name,
  name,
  category: "Communication",
  description: `Description de ${name}`,
  defaultAuthorizationLevel: 2,
  isEnabled: true,
});
const tool: AgentTool = {
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  agentId: ID,
  capability: capability(CAP_A, "Envoyer des e-mails"),
  authorizationLevel: 2,
  grantedAt: "2027-01-01T10:00:00.000Z",
  expiresAt: null,
};
const objective: Objective = {
  id: "dddddddd-0000-4ddd-8ddd-dddddddddddd",
  agentId: ID,
  title: "Doubler le pipeline",
  description: null,
  status: "active",
  periodStart: "2027-01-01",
  periodEnd: "2027-03-31",
  createdAt: "2027-01-01T10:00:00.000Z",
};
const memoryEntry: MemoryEntry = {
  id: "eeeeeeee-0000-4eee-8eee-eeeeeeeeeeee",
  agentId: ID,
  kind: "decision",
  scope: "long_term",
  content: "Geler le budget Q2",
  importance: 5,
  source: "manual",
  createdAt: "2027-01-05T10:00:00.000Z",
  summarizedInto: null,
  coversFrom: null,
  coversTo: null,
  sourceCount: null,
};

const ok = <T,>(data: T) => ({ ok: true as const, data });
function actions(): AgentDetailActions {
  return {
    update: vi.fn(async (patch) => ok({ ...baseAgent, ...patch, configVersion: 4 } as Agent)),
    remove: vi.fn(async () => ok(null)),
    objectives: {
      add: vi.fn(async (input) =>
        ok({ ...objective, id: "ffffffff-0000-4fff-8fff-ffffffffffff", title: input.title }),
      ),
      update: vi.fn(async (_id, patch) => ok({ ...objective, ...patch } as Objective)),
      remove: vi.fn(async () => ok(null)),
    },
    tools: {
      grant: vi.fn(async (grant) =>
        ok({
          ...tool,
          id: "99999999-0000-4999-8999-999999999999",
          capability: capability(grant.capabilityId, "Lire l'agenda"),
        }),
      ),
      revoke: vi.fn(async () => ok(null)),
    },
    memory: {
      add: vi.fn(async (input) =>
        ok({ ...memoryEntry, id: "88888888-0000-4888-8888-888888888888", ...input }),
      ),
      remove: vi.fn(async () => ok(null)),
      compact: vi.fn(async () =>
        ok({
          compacted: true,
          reason: "ok",
          sourceCount: 12,
          tokensBefore: 9000,
          tokensAfter: 2000,
          summaryId: null,
        }),
      ),
    },
  };
}

function setup(overrides: Partial<AgentDetailProps> = {}, handlers = actions()) {
  const props: AgentDetailProps = {
    agent: baseAgent,
    objectives: [objective],
    tools: [tool],
    capabilities: [capability(CAP_A, "Envoyer des e-mails"), capability(CAP_B, "Lire l'agenda")],
    missions: [],
    conversations: [],
    activity: [],
    memory: {
      entries: [memoryEntry],
      stats: { live: 1, summaries: 0, archived: 0, liveTokens: 30 },
      context: {
        text: "## Mémoire opérationnelle\n- Geler le budget Q2",
        tokens: 20,
        budget: 6000,
        included: 1,
        omitted: 0,
      },
    },
    canManage: true,
    actions: handlers,
    onDeleted,
    ...overrides,
  };
  render(
    <ToastProvider>
      <AgentDetail {...props} />
    </ToastProvider>,
  );
  return { handlers, user: userEvent.setup() };
}
const openTab = (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) =>
  user.click(screen.getByRole("tab", { name }));

describe("fonctions pures du formulaire", () => {
  it("parseLines ignore les lignes vides et les espaces", () => {
    expect(parseLines(" a \n\n  b\n")).toEqual(["a", "b"]);
  });
  it("buildProfilePatch ne renvoie que les changements", () => {
    const same = {
      displayName: baseAgent.displayName,
      title: baseAgent.title,
      personality: baseAgent.personality ?? "",
      systemInstructions: baseAgent.systemInstructions,
      responsibilities: baseAgent.responsibilities.join("\n"),
      autonomyLevel: baseAgent.autonomyLevel,
      modelProvider: baseAgent.modelProvider,
      modelName: baseAgent.modelName,
    };
    expect(buildProfilePatch(baseAgent, same)).toEqual({});
    expect(buildProfilePatch(baseAgent, { ...same, title: " Nouveau ", autonomyLevel: 1 })).toEqual(
      {
        title: "Nouveau",
        autonomyLevel: 1,
      },
    );
  });
});

describe("page de détail d'un directeur", () => {
  it("présente la vue d'ensemble : identité, responsabilités, personnalité", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Léa Marchand" })).toBeTruthy();
    expect(screen.getByText("Prospection")).toBeTruthy();
    expect(screen.getByText("Directe et chaleureuse.")).toBeTruthy();
    expect(screen.getByText("n° 3")).toBeTruthy();
  });

  it("modifie instructions et personnalité : seul le changement est envoyé", async () => {
    const { handlers, user } = setup();
    await openTab(user, /instructions/i);
    const save = screen.getByRole("button", { name: "Enregistrer" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    const instructions = screen.getByLabelText(/instructions système/i);
    await user.clear(instructions);
    await user.type(instructions, "Nouvelles instructions détaillées pour la direction.");
    expect(screen.getByText(/change le comportement/i)).toBeTruthy();
    await user.click(save);
    expect(handlers.update).toHaveBeenCalledWith({
      systemInstructions: "Nouvelles instructions détaillées pour la direction.",
    });
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Enregistrer" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
  });

  it("affiche l'erreur de l'API sans perdre la saisie", async () => {
    const handlers = actions();
    handlers.update = vi.fn(async () => ({
      ok: false as const,
      message: "Instructions refusées.",
      fieldErrors: { systemInstructions: "Trop courtes." },
    }));
    const { user } = setup({}, handlers);
    await openTab(user, /instructions/i);
    await user.type(screen.getByLabelText("Personnalité professionnelle"), " Rigoureuse.");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Instructions refusées.");
    expect(
      (screen.getByLabelText("Personnalité professionnelle") as HTMLTextAreaElement).value,
    ).toContain("Rigoureuse.");
  });

  it("ajoute, change le statut et supprime un objectif", async () => {
    const { handlers, user } = setup();
    await openTab(user, /objectifs/i);
    await user.type(
      screen.getByRole("textbox", { name: /Nouvel objectif/ }),
      "Réduire le cycle de vente",
    );
    await user.click(screen.getByRole("button", { name: "Ajouter l'objectif" }));
    expect(handlers.objectives.add).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Réduire le cycle de vente", status: "active" }),
    );
    expect(await screen.findByText("Réduire le cycle de vente")).toBeTruthy();
    await user.selectOptions(screen.getAllByLabelText("Statut")[1]!, "achieved");
    expect(handlers.objectives.update).toHaveBeenCalledWith(expect.any(String), {
      status: "achieved",
    });
    await user.click(
      screen.getByRole("button", { name: "Supprimer l'objectif Doubler le pipeline" }),
    );
    expect(handlers.objectives.remove).toHaveBeenCalledWith(objective.id);
    await waitFor(() => expect(screen.queryByText("Doubler le pipeline")).toBeNull());
  });

  it("autorise un nouvel outil (sans proposer ceux déjà accordés) puis révoque", async () => {
    const { handlers, user } = setup();
    await openTab(user, /outils/i);
    const select = screen.getByLabelText("Outil à autoriser");
    expect(within(select).queryByText(/Envoyer des e-mails/)).toBeNull();
    await user.selectOptions(select, CAP_B);
    await user.click(screen.getByRole("button", { name: "Autoriser" }));
    expect(handlers.tools.grant).toHaveBeenCalledWith({ capabilityId: CAP_B });
    expect(await screen.findByText("Lire l'agenda")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Révoquer Envoyer des e-mails" }));
    expect(handlers.tools.revoke).toHaveBeenCalledWith(tool.id);
    await waitFor(() =>
      expect(screen.queryByText("Description de Envoyer des e-mails")).toBeNull(),
    );
  });

  it("gère la mémoire : ajout épinglé, aperçu du contexte, résumé", async () => {
    const { handlers, user } = setup();
    await openTab(user, /mémoire/i);
    await user.type(
      screen.getByRole("textbox", { name: /^Contenu/ }),
      "Ne jamais relancer avant 9 h",
    );
    await user.click(screen.getByRole("checkbox", { name: /épingler/i }));
    await user.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(handlers.memory.add).toHaveBeenCalledWith({
      kind: "decision",
      content: "Ne jamais relancer avant 9 h",
      importance: 5,
    });
    await user.click(screen.getByRole("button", { name: /voir le contexte/i }));
    expect(screen.getByText(/## Mémoire opérationnelle/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Résumer si nécessaire" }));
    expect(handlers.memory.compact).toHaveBeenCalledWith(false);
    expect(await screen.findByText(/12 entrées résumées/)).toBeTruthy();
  });

  it("affiche « Non disponible » quand missions, conversations et activité sont masquées par la RLS", async () => {
    const { user } = setup({ missions: null, conversations: null, activity: null });
    for (const tab of [/missions/i, /conversations/i, /activité/i]) {
      await openTab(user, tab);
      expect(screen.getByText("Non disponible")).toBeTruthy();
    }
  });

  it("met en pause, puis exige une confirmation pour retirer", async () => {
    const { handlers, user } = setup();
    await openTab(user, /paramètres/i);
    await user.click(screen.getByRole("button", { name: "Mettre en pause" }));
    expect(handlers.update).toHaveBeenCalledWith({ status: "paused" });
    await user.click(await screen.findByRole("button", { name: "Retirer définitivement" }));
    const dialog = await screen.findByRole("dialog", { name: "Retirer cet agent ?" });
    await user.click(within(dialog).getByRole("button", { name: "Retirer définitivement" }));
    expect(handlers.update).toHaveBeenLastCalledWith({ status: "retired" });
  });

  it("supprime un brouillon après confirmation et revient à la liste", async () => {
    const { handlers, user } = setup({ agent: { ...baseAgent, status: "draft" } });
    await openTab(user, /paramètres/i);
    await user.click(screen.getByRole("button", { name: "Supprimer cet agent" }));
    const dialog = await screen.findByRole("dialog", { name: "Supprimer cet agent ?" });
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));
    expect(handlers.remove).toHaveBeenCalled();
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });

  it("agent actif : pas de suppression directe ; agent retiré : fiche en lecture seule", async () => {
    const { user } = setup();
    await openTab(user, /paramètres/i);
    expect(screen.queryByRole("button", { name: "Supprimer cet agent" })).toBeNull();
    cleanup();
    const retired = setup({ agent: { ...baseAgent, status: "retired" } });
    expect(screen.getByText(/est retiré/i)).toBeTruthy();
    await openTab(retired.user, /instructions/i);
    expect(screen.queryByRole("button", { name: "Enregistrer" })).toBeNull();
  });

  it("sans droit de gestion : consultation seule", async () => {
    const { user } = setup({ canManage: false });
    await openTab(user, /objectifs/i);
    expect(screen.queryByRole("button", { name: "Ajouter l'objectif" })).toBeNull();
    await openTab(user, /outils/i);
    expect(screen.queryByRole("button", { name: "Autoriser" })).toBeNull();
    await openTab(user, /instructions/i);
    expect(screen.getByText(/pas la modifier/i)).toBeTruthy();
  });

  it("n'a pas de violation d'accessibilité (vue d'ensemble)", async () => {
    setup();
    await expectNoA11yViolations(document.body);
  });
});
