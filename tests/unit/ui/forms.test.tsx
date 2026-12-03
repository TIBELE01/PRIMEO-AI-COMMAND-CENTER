// @vitest-environment jsdom
import { Checkbox, Select, Switch, TextField, Textarea } from "@primeo/ui";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations } from "./a11y";

afterEach(cleanup);

describe("champs de formulaire", () => {
  it("relient libellé, aide et erreur au contrôle", () => {
    render(
      <>
        <TextField label="Titre" hint="Court et explicite" />
        <TextField label="Budget" error="Montant invalide" required />
      </>,
    );
    const title = screen.getByLabelText("Titre");
    expect(title.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(title.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Court et explicite",
    );

    const budget = screen.getByLabelText(/Budget/);
    expect(budget.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(budget.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Montant invalide",
    );
    expect((budget as HTMLInputElement).required).toBe(true);
  });

  it("masque l'aide quand une erreur est affichée", () => {
    render(<TextField label="Échéance" hint="JJ/MM/AAAA" error="Date invalide" />);
    expect(screen.queryByText("JJ/MM/AAAA")).toBeNull();
    expect(screen.getByText("Date invalide")).toBeTruthy();
  });

  it("Select et Textarea sont étiquetés et utilisables", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Select label="Priorité" defaultValue="normal">
          <option value="low">Basse</option>
          <option value="normal">Normale</option>
          <option value="high">Haute</option>
        </Select>
        <Textarea label="Consignes" hint="Décrivez le résultat attendu" />
      </>,
    );
    await user.selectOptions(screen.getByLabelText("Priorité"), "high");
    expect((screen.getByLabelText("Priorité") as HTMLSelectElement).value).toBe("high");
    await user.type(screen.getByLabelText("Consignes"), "Préparer le rapport");
    expect((screen.getByLabelText("Consignes") as HTMLTextAreaElement).value).toBe(
      "Préparer le rapport",
    );
  });

  it("la case à cocher se coche via son libellé", async () => {
    const user = userEvent.setup();
    render(<Checkbox label="Recevoir les alertes" description="Par e-mail" />);
    await user.click(screen.getByText("Recevoir les alertes"));
    expect((screen.getByLabelText("Recevoir les alertes") as HTMLInputElement).checked).toBe(true);
  });

  it("l'interrupteur bascule, au clic comme au clavier, et notifie", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Switch
        label="Rapports quotidiens"
        description="Chaque matin"
        onCheckedChange={onChange}
        name="daily"
      />,
    );
    const toggle = screen.getByRole("switch", { name: "Rapports quotidiens" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    toggle.focus();
    await user.keyboard(" ");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(onChange.mock.calls).toEqual([[true], [false]]);
    expect(document.querySelector<HTMLInputElement>('input[name="daily"]')?.value).toBe("false");
  });

  it("respecte l'attribut disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch label="Verrouillé" disabled onCheckedChange={onChange} />);
    await user.click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ne présente aucune violation d'accessibilité", async () => {
    const { container } = render(
      <form>
        <TextField label="Titre" hint="Aide" />
        <TextField label="Budget" error="Erreur" required />
        <Select label="Priorité">
          <option>Normale</option>
        </Select>
        <Textarea label="Consignes" />
        <Checkbox label="Option" description="Détail" />
        <Switch label="Réglage" description="Détail" />
      </form>,
    );
    await expectNoA11yViolations(container);
  });
});
