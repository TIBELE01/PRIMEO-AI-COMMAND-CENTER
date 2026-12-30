// @vitest-environment jsdom
import type { OpenCodeAgent } from "@primeo/shared";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { founderSummary } from "../../../apps/web/src/components/team/chat-panel";
import { TeamHierarchy } from "../../../apps/web/src/components/team/team-hierarchy";
import { visibleSections } from "../../../apps/web/src/components/settings/sections";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const agent = (n: number, overrides: Partial<OpenCodeAgent>): OpenCodeAgent => ({
  id: uuid(n),
  opencodeId: `agent-${n}`,
  name: `agent-${n}`,
  displayName: `Agent ${n}`,
  description: null,
  role: "operationnel",
  direction: null,
  mode: "primary",
  modelProvider: null,
  modelName: null,
  color: "#0055FF",
  sortOrder: n,
  isPrimary: false,
  metadata: {},
  syncedAt: "2026-12-29T00:00:00.000Z",
  ...overrides,
});

const dg = agent(1, { displayName: "DG IA", role: "dg", isPrimary: true });
const directions = [
  agent(2, { displayName: "Direction Marketing", role: "direction", direction: "marketing" }),
  agent(3, { displayName: "Direction Finance", role: "direction", direction: "finance" }),
];
const operationals = [
  agent(4, { displayName: "Graphiste", direction: "marketing", metadata: { department: "marketing" } }),
  agent(5, { displayName: "Analyste", direction: "finance", metadata: { department: "finance" } }),
];
const all = [dg, ...directions, ...operationals];

describe("messagerie à deux niveaux (Fondateur / Détails techniques)", () => {
  it("extrait un résumé court et naturel, sépare logs et chemins", () => {
    const raw = [
      "Vidéo produite et déposée sur Google Drive.",
      "$ ffmpeg -i plan-01.mp4 -c:v libx264",
      "Chemin : workspace/02-marketing/graphiste-motion-designer/primeo-studio-evolution/plan-01.mp4",
      "sha256 95885f52a55e037c59f7906bffc30254",
    ].join("\n");
    const split = founderSummary(raw);
    expect(split.summary).toBe("Vidéo produite et déposée sur Google Drive.");
    expect(split.technical).toBe(true);
  });

  it("ne masque pas une réponse purement technique", () => {
    const split = founderSummary("$ node scripts/primeo-studio.mjs produire\nHTTP 401 authentication_error");
    expect(split.summary).toContain("node scripts/primeo-studio.mjs");
    expect(split.technical).toBe(true);
  });
});

describe("navigation hiérarchique réelle", () => {
  it("propose DG IA → Équipe avec les deux actions Messagerie et Équipe", () => {
    render(<TeamHierarchy agents={all} threads={[]} level="dg" />);
    expect(screen.getByRole("heading", { name: "Direction générale IA" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Messagerie/i }).getAttribute("href")).toBe(
      `/team/${dg.id}`,
    );
    expect(
      screen.getAllByRole("link", { name: /^Équipe$/i }).map((link) => link.getAttribute("href")),
    ).toContain("/team/hierarchie/directions");
  });

  it("affiche les directions en 2 cartes par ligne sur mobile et desktop", () => {
    const { container } = render(<TeamHierarchy agents={all} threads={[]} level="directions" />);
    expect(screen.getByRole("heading", { name: /7 directions/i })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Direction Marketing" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Direction Finance" })).toBeTruthy();
    expect(container.querySelector(".grid-cols-2")).toBeTruthy();
    expect(container.querySelector(".sm\\:gap-4")).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: /^Équipe$/i }).map((link) => link.getAttribute("href")),
    ).toContain(`/team/hierarchie/directions/${directions[0]?.id}`);
  });

  it("filtre les opérationnels de la direction choisie et permet le retour", () => {
    render(
      <TeamHierarchy
        agents={all}
        threads={[]}
        level="operationnels"
        directorId={directions[0]?.id}
      />,
    );
    expect(screen.getByText(/Direction Marketing — équipe opérationnelle/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Graphiste" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Analyste" })).toBeNull();
    expect(screen.getByRole("link", { name: /Retour/ }).getAttribute("href")).toBe(
      "/team/hierarchie/directions",
    );
  });
});

describe("espace sécurisé Voix & Studio", () => {
  it("n'apparaît que pour secrets.manage", () => {
    expect(visibleSections([]).map((s) => s.label)).not.toContain("Voix & Studio");
    expect(visibleSections(["secrets.manage"]).map((s) => s.label)).toContain("Voix & Studio");
  });
});
