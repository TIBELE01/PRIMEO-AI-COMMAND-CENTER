// @vitest-environment jsdom
import {
  Breadcrumb,
  Button,
  Drawer,
  DropdownMenu,
  MenuItem,
  MenuLabel,
  MenuLink,
  MenuSeparator,
  Modal,
  Pagination,
  Tabs,
  ToastProvider,
  pageWindow,
  useToast,
} from "@primeo/ui";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations } from "./a11y";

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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Tabs", () => {
  const items = [
    { id: "a", label: "Missions", content: <p>Contenu A</p>, count: 3 },
    { id: "b", label: "Validations", content: <p>Contenu B</p> },
    { id: "c", label: "Archives", content: <p>Contenu C</p>, disabled: true },
  ];

  it("affiche le panneau de l'onglet sélectionné et suit les flèches", async () => {
    const user = userEvent.setup();
    render(<Tabs label="Sections" items={items} />);
    expect(screen.getByRole("tabpanel").textContent).toBe("Contenu A");

    screen.getByRole("tab", { name: /Missions/ }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Validations" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Validations" }));
    expect(screen.getByRole("tabpanel").textContent).toBe("Contenu B");

    // L'onglet désactivé est sauté : retour au premier.
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: /Missions/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Validations" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("gère le tabindex tournant et relie onglet et panneau", () => {
    render(<Tabs label="Sections" items={items} />);
    const [first, second] = screen.getAllByRole("tab");
    expect(first!.getAttribute("tabindex")).toBe("0");
    expect(second!.getAttribute("tabindex")).toBe("-1");
    const panel = screen.getByRole("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe(first!.id);
    expect(first!.getAttribute("aria-controls")).toBe(panel.id);
  });

  it("fonctionne en mode contrôlé", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<Tabs label="Sections" items={items} value="a" onValueChange={onValueChange} />);
    await user.click(screen.getByRole("tab", { name: "Validations" }));
    expect(onValueChange).toHaveBeenCalledWith("b");
    expect(screen.getByRole("tabpanel").textContent).toBe("Contenu A");
  });
});

describe("DropdownMenu", () => {
  function Menu({ onSignOut = vi.fn() }: { onSignOut?: () => void }) {
    return (
      <DropdownMenu
        label="Menu utilisateur"
        trigger={(props) => <button {...props}>Compte</button>}
      >
        <MenuLabel>
          <p>Marie Dupont</p>
        </MenuLabel>
        <MenuSeparator />
        <MenuLink href="/settings">Paramètres</MenuLink>
        <MenuItem onClick={onSignOut}>Se déconnecter</MenuItem>
      </DropdownMenu>
    );
  }

  it("est fermé au départ et s'ouvre au clic avec le focus sur le premier élément", async () => {
    const user = userEvent.setup();
    render(<Menu />);
    const trigger = screen.getByRole("button", { name: "Compte" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();

    await user.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menu", { name: "Menu utilisateur" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Paramètres" }));
  });

  it("se parcourt aux flèches et se referme avec Échap en rendant le focus", async () => {
    const user = userEvent.setup();
    render(<Menu />);
    const trigger = screen.getByRole("button", { name: "Compte" });
    await user.click(trigger);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Se déconnecter" }));
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Paramètres" }));
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Se déconnecter" }));

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("s'ouvre avec la flèche du bas depuis le déclencheur", async () => {
    const user = userEvent.setup();
    render(<Menu />);
    screen.getByRole("button", { name: "Compte" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("exécute l'action puis se referme ; se referme aussi au clic extérieur", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    render(
      <>
        <Menu onSignOut={onSignOut} />
        <p>Ailleurs</p>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Compte" }));
    await user.click(screen.getByRole("menuitem", { name: "Se déconnecter" }));
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Compte" }));
    await user.click(screen.getByText("Ailleurs"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("garde un bouton d'envoi de formulaire fonctionnel malgré la fermeture", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <DropdownMenu label="Compte" trigger={(props) => <button {...props}>Ouvrir</button>}>
        <form onSubmit={onSubmit}>
          <MenuItem type="submit">Se déconnecter</MenuItem>
        </form>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "Ouvrir" }));
    await user.click(screen.getByRole("menuitem", { name: "Se déconnecter" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("ne présente aucune violation d'accessibilité, ouvert ou fermé", async () => {
    const user = userEvent.setup();
    const { container } = render(<Menu />);
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole("button", { name: "Compte" }));
    await expectNoA11yViolations(container);
  });
});

describe("Modal et Drawer", () => {
  it("la modale s'ouvre, est nommée et se ferme par le bouton ou l'arrière-plan", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(
      <Modal open onClose={onClose} title="Approuver ?" description="Action de niveau 2">
        Contenu
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Approuver ?" });
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(onClose).toHaveBeenCalledOnce();
    await user.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
    await expectNoA11yViolations(container);
  });

  it("le tiroir se ferme et expose son titre", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Drawer open onClose={onClose} title="Navigation">
        <nav aria-label="Principale">
          <a href="/missions">Missions</a>
        </nav>
      </Drawer>,
    );
    expect(screen.getByRole("dialog", { name: "Navigation" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Pagination", () => {
  it.each([
    [1, 5, [1, 2, 3, 4, 5]],
    [1, 20, [1, 2, 3, 4, "ellipsis", 20]],
    [10, 20, [1, "ellipsis", 9, 10, 11, "ellipsis", 20]],
    [20, 20, [1, "ellipsis", 17, 18, 19, 20]],
  ])("page %i sur %i", (page, count, expected) => {
    expect(pageWindow(page, count)).toEqual(expected);
  });

  it("marque la page courante, désactive les bornes et notifie les changements", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const { rerender } = render(<Pagination page={1} pageCount={5} onPageChange={onPageChange} />);
    expect((screen.getByRole("button", { name: /Précédent/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Page 1" }).getAttribute("aria-current")).toBe(
      "page",
    );

    await user.click(screen.getByRole("button", { name: "Page 3" }));
    await user.click(screen.getByRole("button", { name: /Suivant/ }));
    expect(onPageChange.mock.calls).toEqual([[3], [2]]);

    rerender(<Pagination page={5} pageCount={5} onPageChange={onPageChange} />);
    expect((screen.getByRole("button", { name: /Suivant/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("ne présente aucune violation d'accessibilité", async () => {
    const { container } = render(
      <Pagination page={4} pageCount={12} onPageChange={() => undefined} />,
    );
    await expectNoA11yViolations(container);
  });
});

describe("Breadcrumb", () => {
  it("indique la page courante et n'en fait pas un lien", () => {
    const { container } = render(
      <Breadcrumb
        items={[
          { label: "Accueil", href: "/" },
          { label: "Missions", href: "/missions" },
          { label: "M-2026-000001" },
        ]}
      />,
    );
    expect(screen.getByRole("navigation", { name: "Fil d'Ariane" })).toBeTruthy();
    expect(screen.getByText("M-2026-000001").getAttribute("aria-current")).toBe("page");
    expect(within(container).getAllByRole("link")).toHaveLength(2);
  });
});

describe("Toast", () => {
  function Trigger() {
    const { toast } = useToast();
    return (
      <>
        <Button
          onClick={() =>
            toast({ title: "Mission créée", description: "M-2026-000001", tone: "success" })
          }
        >
          Succès
        </Button>
        <Button onClick={() => toast({ title: "Échec de l'envoi", tone: "danger", duration: 0 })}>
          Erreur
        </Button>
      </>
    );
  }

  it("affiche une notification annoncée, la ferme à la main ou au bout du délai", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Succès" }));
    expect(screen.getByRole("status").textContent).toContain("Mission créée");
    act(() => {
      vi.advanceTimersByTime(6100);
    });
    expect(screen.queryByRole("status")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Erreur" }));
    expect(screen.getByRole("alert").textContent).toContain("Échec de l'envoi");
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole("alert")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fermer la notification" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("exige un fournisseur", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Trigger />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});
