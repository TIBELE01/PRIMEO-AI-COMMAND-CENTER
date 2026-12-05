// @vitest-environment jsdom
import type { Agent, Capability, Department } from "@primeo/shared";
import { agentCreateSchema } from "@primeo/shared";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentWizard,
  suggestInstructions,
  toCreateInput,
  validateStep,
  type WizardDraft,
} from "../../../apps/web/src/components/agents/agent-wizard";
import { expectNoA11yViolations } from "../ui/a11y";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
afterEach(cleanup);

const DEPT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CAP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const departments: Department[] = [
  { id: DEPT, slug: "commercial", name: "Direction commerciale", description: null },
  {
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    slug: "finance",
    name: "Direction financière",
    description: null,
  },
];
const capabilities: Capability[] = [
  {
    id: CAP,
    slug: "email.send",
    name: "Envoyer des e-mails",
    category: "Communication",
    description: "Rédige et envoie des e-mails.",
    defaultAuthorizationLevel: 2,
    isEnabled: true,
  },
  {
    id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    slug: "off",
    name: "Outil désactivé",
    category: "Communication",
    description: "x",
    defaultAuthorizationLevel: 2,
    isEnabled: false,
  },
];
const created = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Léa Marchand",
} as Agent;

const emptyDraft: WizardDraft = {
  displayName: "",
  title: "",
  departmentId: "",
  personality: "",
  systemInstructions: "",
  responsibilities: "",
  capabilityIds: [],
  objectives: [],
  autonomyLevel: 2,
};

describe("assistant — fonctions pures", () => {
  it("valide chaque étape", () => {
    expect(Object.keys(validateStep("identity", emptyDraft)).sort()).toEqual([
      "departmentId",
      "displayName",
      "title",
    ]);
    expect(validateStep("personality", emptyDraft)).toEqual({});
    expect(
      validateStep("instructions", { ...emptyDraft, systemInstructions: "court" })
        .systemInstructions,
    ).toBeTruthy();
    expect(
      validateStep("objectives", {
        ...emptyDraft,
        objectives: [
          { title: " ", periodStart: "2027-01-01", periodEnd: "2027-02-01" },
          { title: "x", periodStart: "2027-05-01", periodEnd: "2027-02-01" },
        ],
      }),
    ).toHaveProperty("objective-0");
  });
  it("produit une entrée acceptée par le schéma de l'API", () => {
    const input = toCreateInput(
      {
        ...emptyDraft,
        displayName: " Léa ",
        title: "Directrice",
        departmentId: DEPT,
        systemInstructions: suggestInstructions(
          { displayName: "Léa", title: "Directrice" },
          "Direction commerciale",
        ),
        responsibilities: "A\n\n B ",
        objectives: [{ title: "Obj", periodStart: "2027-01-01", periodEnd: "2027-03-01" }],
      },
      capabilities.slice(0, 1),
    );
    const parsed = agentCreateSchema.parse(input);
    expect(parsed).toMatchObject({
      displayName: "Léa",
      kind: "director",
      status: "active",
      responsibilities: ["A", "B"],
    });
    expect(parsed.tools).toEqual([{ capabilityId: CAP }]);
  });
  it("le modèle d'instructions nomme le directeur et sa direction", () => {
    const text = suggestInstructions(
      { displayName: "Léa", title: "Directrice commerciale IA" },
      "Direction commerciale",
    );
    expect(text).toContain("Tu es Léa, Directrice commerciale IA de la Direction commerciale");
    expect(text.length).toBeGreaterThan(200);
  });
});

describe("assistant de création d'un directeur", () => {
  async function fillIdentity(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByRole("textbox", { name: /^Nom/ }), "Léa Marchand");
    await user.type(
      screen.getByRole("textbox", { name: /^Fonction/ }),
      "Directrice commerciale IA",
    );
    await user.selectOptions(screen.getByLabelText(/direction de rattachement/i), DEPT);
  }

  it("bloque l'étape d'identité tant qu'elle est incomplète", async () => {
    const user = userEvent.setup();
    render(
      <AgentWizard
        departments={departments}
        capabilities={capabilities}
        actions={{ create: vi.fn() }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Suivant" }));
    expect(screen.getByText("Le nom est obligatoire.")).toBeTruthy();
    expect(screen.getByText("Choisissez une direction.")).toBeTruthy();
    expect(screen.getByText(/Étape 1 sur 7/)).toBeTruthy();
  });

  it("parcourt les sept étapes et crée le directeur avec les bonnes données", async () => {
    const user = userEvent.setup();
    const create = vi.fn(async () => ({ ok: true as const, data: created }));
    render(
      <AgentWizard departments={departments} capabilities={capabilities} actions={{ create }} />,
    );

    await fillIdentity(user);
    await user.click(screen.getByRole("button", { name: "Suivant" }));

    await user.click(screen.getByRole("button", { name: "Direct et orienté résultats" }));
    expect(
      (screen.getByLabelText("Personnalité professionnelle") as HTMLTextAreaElement).value,
    ).toContain("va à l'essentiel");
    await user.click(screen.getByRole("button", { name: "Suivant" }));

    await user.click(screen.getByRole("button", { name: "Suivant" }));
    expect(screen.getByText(/20 caractères minimum/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Pré-remplir avec un modèle" }));
    expect((screen.getByLabelText(/instructions système/i) as HTMLTextAreaElement).value).toContain(
      "Tu es Léa Marchand",
    );
    await user.click(screen.getByRole("button", { name: "Suivant" }));

    expect(screen.queryByText("Outil désactivé")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /envoyer des e-mails/i }));
    await user.click(screen.getByRole("button", { name: "Suivant" }));

    await user.click(screen.getByRole("button", { name: /ajouter un objectif/i }));
    await user.type(
      screen.getByRole("textbox", { name: /titre de l'objectif 1/i }),
      "Doubler le pipeline",
    );
    await user.click(screen.getByRole("button", { name: "Suivant" }));

    await user.click(screen.getByRole("radio", { name: /autonome/i }));
    await user.click(screen.getByRole("button", { name: "Suivant" }));

    // Récapitulatif
    expect(screen.getByText("Léa Marchand")).toBeTruthy();
    expect(screen.getByText("Doubler le pipeline", { exact: false })).toBeTruthy();
    expect(screen.getByText("Envoyer des e-mails")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Créer le directeur" }));

    expect(create).toHaveBeenCalledTimes(1);
    const sent = (create.mock.calls[0] as unknown as [unknown])[0];
    expect(sent).toMatchObject({
      displayName: "Léa Marchand",
      title: "Directrice commerciale IA",
      departmentId: DEPT,
      autonomyLevel: 1,
      status: "active",
      tools: [{ capabilityId: CAP }],
      objectives: [expect.objectContaining({ title: "Doubler le pipeline" })],
    });
    expect(agentCreateSchema.safeParse(sent).success).toBe(true);

    expect(await screen.findByText("Léa Marchand est prêt")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ouvrir la fiche" }).getAttribute("href")).toBe(
      `/directors/${created.id}`,
    );
  });

  it("permet de revenir en arrière sans perdre la saisie et de modifier depuis le récapitulatif", async () => {
    const user = userEvent.setup();
    render(
      <AgentWizard
        departments={departments}
        capabilities={capabilities}
        actions={{ create: vi.fn() }}
      />,
    );
    await fillIdentity(user);
    await user.click(screen.getByRole("button", { name: "Suivant" }));
    await user.click(screen.getByRole("button", { name: "Précédent" }));
    expect((screen.getByRole("textbox", { name: /^Nom/ }) as HTMLInputElement).value).toBe(
      "Léa Marchand",
    );
    // Les étapes non atteintes ne sont pas cliquables.
    expect(
      (screen.getByRole("button", { name: /Récapitulatif/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("affiche l'erreur de création et permet de réessayer", async () => {
    const user = userEvent.setup();
    const create = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, message: "Création refusée." })
      .mockResolvedValueOnce({ ok: true as const, data: created });
    render(<AgentWizard departments={departments} capabilities={[]} actions={{ create }} />);
    await fillIdentity(user);
    await user.click(screen.getByRole("button", { name: "Suivant" }));
    await user.click(screen.getByRole("button", { name: "Suivant" }));
    await user.click(screen.getByRole("button", { name: "Pré-remplir avec un modèle" }));
    for (let i = 0; i < 4; i += 1)
      await user.click(screen.getByRole("button", { name: "Suivant" }));
    await user.click(screen.getByRole("button", { name: "Créer le directeur" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Création refusée.");
    await user.click(screen.getByRole("button", { name: "Créer le directeur" }));
    await waitFor(() => expect(screen.getByText("Léa Marchand est prêt")).toBeTruthy());
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("n'a pas de violation d'accessibilité", async () => {
    const { container } = render(
      <AgentWizard
        departments={departments}
        capabilities={capabilities}
        actions={{ create: vi.fn() }}
      />,
    );
    await expectNoA11yViolations(container);
  });
});
