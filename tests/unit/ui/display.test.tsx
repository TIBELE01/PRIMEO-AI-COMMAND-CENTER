// @vitest-environment jsdom
import {
  Alert,
  Avatar,
  Badge,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  Skeleton,
  SkeletonText,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeaderCell,
  TableRow,
  iconNames,
  initialsOf,
} from "@primeo/ui";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { expectNoA11yViolations } from "./a11y";

afterEach(cleanup);

describe("Table", () => {
  it("la zone de défilement est focalisable et nommée par la légende", () => {
    render(
      <Table caption="Missions en cours">
        <TableHead>
          <TableRow>
            <TableHeaderCell>Mission</TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          <TableRow>
            <TableCell>Audit</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const region = screen.getByRole("region", { name: "Missions en cours" });
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(screen.getByRole("table", { name: "Missions en cours" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Mission" }).getAttribute("scope")).toBe("col");
  });

  it("affiche un état vide sur toute la largeur", () => {
    const { container } = render(
      <Table caption="Vide">
        <TableBody>
          <TableEmpty columns={4}>Aucune mission.</TableEmpty>
        </TableBody>
      </Table>,
    );
    expect(container.querySelector("td")?.getAttribute("colspan")).toBe("4");
  });
});

describe("EmptyState", () => {
  it("utilise le niveau de titre demandé", () => {
    const { rerender } = render(<EmptyState title="Aucune mission" />);
    expect(screen.getByRole("heading", { level: 2, name: "Aucune mission" })).toBeTruthy();
    rerender(<EmptyState title="Page introuvable" headingLevel={1} />);
    expect(screen.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeTruthy();
  });
});

describe("Icon", () => {
  it("est décorative par défaut et nommée si un libellé est fourni", () => {
    const { container, rerender } = render(<Icon name="check" />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    rerender(<Icon name="alert" label="Attention" />);
    expect(screen.getByRole("img", { name: "Attention" })).toBeTruthy();
  });

  it("chaque icône déclarée se dessine", () => {
    for (const name of iconNames) {
      const { container, unmount } = render(<Icon name={name} />);
      expect(container.querySelector("svg")?.children.length, name).toBeGreaterThan(0);
      unmount();
    }
  });
});

describe("Avatar, ProgressBar, StatCard", () => {
  it("calcule les initiales", () => {
    expect(initialsOf("Marie Dupont")).toBe("MD");
    expect(initialsOf("Primeo")).toBe("P");
    expect(initialsOf("Jean-Pierre de la Fontaine")).toBe("JD");
    expect(initialsOf("")).toBe("");
  });

  it("l'avatar est décoratif ou nommé", () => {
    const { rerender } = render(<Avatar name="Marie Dupont" />);
    expect(screen.queryByRole("img")).toBeNull();
    rerender(<Avatar name="Marie Dupont" decorative={false} />);
    expect(screen.getByRole("img", { name: "Marie Dupont" })).toBeTruthy();
  });

  it("la barre de progression expose sa valeur, bornée à 0–100", () => {
    const { rerender } = render(<ProgressBar label="Avancement" value={45.4} showValue />);
    const bar = screen.getByRole("progressbar", { name: "Avancement" });
    expect(bar.getAttribute("aria-valuenow")).toBe("45");
    expect(screen.getByText("45 %")).toBeTruthy();
    rerender(<ProgressBar label="Avancement" value={140} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    rerender(<ProgressBar label="Avancement" value={-5} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  });

  it("la carte d'indicateur affiche valeur et variation", () => {
    render(
      <StatCard
        label="Missions"
        value="12"
        trend={{ direction: "up", label: "+3 cette semaine" }}
      />,
    );
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("+3 cette semaine")).toBeTruthy();
  });
});

describe("accessibilité de l'ensemble", () => {
  it("ne présente aucune violation d'accessibilité", async () => {
    const { container } = render(
      <main>
        <PageHeader
          eyebrow="Mission Control"
          title="Missions"
          description="Suivi des missions."
          actions={<Badge>À venir</Badge>}
        />
        <Card>
          <CardHeader title="Résumé" description="Vue d'ensemble" />
          <CardBody>
            <Alert tone="warning" title="Validation requise">
              Une décision attend votre accord.
            </Alert>
            <Alert tone="danger">Échec.</Alert>
            <ProgressBar label="Avancement" value={60} showValue />
            <div role="status" aria-busy="true">
              <span className="sr-only">Chargement</span>
              <Skeleton className="h-4 w-10" />
              <SkeletonText />
            </div>
            <StatCard
              label="Missions"
              value="12"
              trend={{ direction: "down", label: "-2" }}
              icon={<Icon name="missions" />}
            />
            <EmptyState title="Aucune donnée" description="Rien à afficher." />
          </CardBody>
          <CardFooter>
            <Avatar name="Marie Dupont" />
          </CardFooter>
        </Card>
        <Table caption="Missions">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Mission</TableHeaderCell>
              <TableHeaderCell align="right">Avancement</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            <TableRow>
              <TableCell>Audit</TableCell>
              <TableCell align="right">45 %</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </main>,
    );
    await expectNoA11yViolations(container);
  });
});
