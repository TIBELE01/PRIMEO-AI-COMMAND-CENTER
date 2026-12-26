import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { iconNames } from "@primeo/ui";
import { describe, expect, it } from "vitest";
import {
  getModule,
  isActivePath,
  MODULES,
  modulesByGroup,
  sectionLabel,
} from "../../../apps/web/src/config/modules";

const APP = resolve(import.meta.dirname, "../../../apps/web/src/app/(command-center)");

describe("configuration des modules", () => {
  it("déclare les 8 modules du cahier des charges et les paramètres", () => {
    expect(MODULES.map((item) => item.eyebrow)).toEqual([
      "Executive Dashboard",
      "Mission Control",
      "Approval Center",
      "Communication Center",
      "AI Team",
      "Centre de notifications",
      "AI Directors",
      "Organization Chart",
      "Performance Center",
      "Reports Center",
      "Alerts Center",
      "Integrations",
      "Executive Meetings",
      "Security Audit",
      "Safeguards",
      "Orchestration",
      "Gestion des documents",
      "Administration",
    ]);
  });

  it("n'a ni identifiant ni adresse en double", () => {
    expect(new Set(MODULES.map((item) => item.id)).size).toBe(MODULES.length);
    expect(new Set(MODULES.map((item) => item.href)).size).toBe(MODULES.length);
  });

  it.each(MODULES.map((item) => [item.id, item.href] as const))(
    "le module %s a sa page (%s)",
    (_id, href) => {
      const file = href === "/" ? "page.tsx" : `${href.slice(1)}/page.tsx`;
      expect(existsSync(resolve(APP, file)), file).toBe(true);
    },
  );

  it("n'utilise que des icônes du design system", () => {
    for (const item of MODULES) {
      expect(iconNames, item.id).toContain(item.icon);
    }
  });

  it("décrit chaque module et ce qu'il permettra", () => {
    for (const item of MODULES) {
      expect(item.description.length, item.id).toBeGreaterThan(30);
      expect(item.capabilities.length, item.id).toBeGreaterThanOrEqual(3);
    }
  });

  it("regroupe tous les modules dans la navigation", () => {
    const grouped = modulesByGroup().flatMap((group) => group.modules.map((item) => item.id));
    expect(grouped.sort()).toEqual(MODULES.map((item) => item.id).sort());
  });

  it("un module à venir utilise la page commune ; un module disponible a sa propre page", () => {
    for (const item of MODULES.filter((entry) => entry.id !== "dashboard")) {
      const source = readFileSync(resolve(APP, `${item.href.slice(1)}/page.tsx`), "utf8");
      expect(source, item.id).toContain(`moduleMetadata("${item.id}")`);
      if ((item.status as string) === "soon") {
        expect(source, item.id).toContain(`<ModulePage id="${item.id}" />`);
      } else {
        expect(source, item.id).not.toContain("<ModulePage");
      }
    }
  });
});

describe("navigation active et fil d'Ariane", () => {
  it("le tableau de bord n'est actif que sur « / »", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/missions", "/")).toBe(false);
  });

  it("un module est actif sur sa page et ses sous-pages, pas sur un préfixe voisin", () => {
    expect(isActivePath("/missions", "/missions")).toBe(true);
    expect(isActivePath("/missions/M-2026-000001", "/missions")).toBe(true);
    expect(isActivePath("/missions-archivees", "/missions")).toBe(false);
  });

  it("donne le libellé de la section, y compris pour la page de référence", () => {
    expect(sectionLabel("/approvals")).toBe("Validations");
    expect(sectionLabel("/design-system")).toBe("Design system");
    expect(sectionLabel("/page-inconnue")).toBeNull();
  });

  it("getModule échoue clairement sur un identifiant inconnu", () => {
    expect(() => getModule("inconnu" as never)).toThrow(/inconnu/);
  });
});
