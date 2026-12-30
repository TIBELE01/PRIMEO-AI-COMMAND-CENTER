import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertLoopbackUrl, readOpenCodePassword } from "../../../apps/connector/src/discovery";
import {
  mapOpenCodeAgents,
  parseDemandeFile,
  scanWorkspace,
  writeDecisionFile,
} from "../../../apps/connector/src/workspace";

async function put(root: string, relativePath: string, content: string): Promise<void> {
  const target = join(root, relativePath);
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, content, "utf8");
}

describe("espace de travail primeo-ai-team — lecture seule et écriture gouvernée", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "primeo-team-"));
    await mkdir(join(root, ".opencode"), { recursive: true });
    await mkdir(join(root, "workspace"), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("analyse missions, rapports, synthèses, journal, décisions et demandes", async () => {
    await put(
      root,
      "workspace/00-direction/missions/M-2026-001.md",
      "# Mission d'audit\n\n**Objet** : Audit de contrôle\n**Statut** : terminé\n",
    );
    await put(
      root,
      "workspace/01-finance/comptable/rapports/2026-12-26-rapport.md",
      "# Rapport comptable OHADA\n\nContenu.\n",
    );
    await put(root, "workspace/00-direction/syntheses/SYN-002.md", "# Synthèse 2\n");
    await put(root, "workspace/00-direction/syntheses/SYN-001.md", "# Synthèse 1\n");
    await put(
      root,
      "workspace/90-partage/journal/2026.jsonl",
      '{"ts":"2026-12-25T10:00:00.000Z","action":"a"}\n{"ts":"2026-12-26T09:00:00.000Z","action":"b"}\n',
    );
    await put(
      root,
      "workspace/90-partage/decisions/2026-12-26-validation-V-2026-001.md",
      "# Décision\n",
    );
    await put(
      root,
      "workspace/99-validations/demandes/V-2026-001.md",
      "# Valider la dépense fictive\n\n**Niveau** : N1\n**Demandeur** : direction/finance\n**Mission** : M-2026-001\n**Date** : 2026-12-26\n",
    );
    await put(
      root,
      "workspace/99-validations/decisions/V-2026-001.json",
      '{"decision":"approved"}',
    );
    await put(
      root,
      "workspace/00-direction/evenements/taches-fondateur.json",
      JSON.stringify({
        taches: [
          {
            id: "T-1",
            titre: "Payer le fournisseur fictif",
            type: "paiement",
            priorite: "N2",
            actions: ["Confirmer le paiement"],
          },
        ],
      }),
    );
    await put(
      root,
      "workspace/00-direction/evenements/plan.json",
      JSON.stringify({
        tachesFondateur: [
          { id: "T-1", titre: "Doublon ignoré" },
          { id: "T-2", titre: "Relancer la banque", type: "relance" },
        ],
      }),
    );

    const now = new Date("2026-12-26T12:00:00.000Z");
    const scan = await scanWorkspace(root, {
      automations: [{ id: "auto-1", name: "Veille", status: "active" }],
      mcp: [{ name: "zoho", status: "connected" }],
      now,
    });

    expect(scan.snapshot.generatedAt).toBe(now.toISOString());
    expect(scan.snapshot.missions).toEqual([
      expect.objectContaining({
        id: "M-2026-001",
        title: "Audit de contrôle",
        status: "terminé",
      }),
    ]);
    expect(scan.snapshot.reports.count).toBe(1);
    expect(scan.snapshot.reports.recent[0]).toEqual(
      expect.objectContaining({
        title: "Rapport comptable OHADA",
        path: "workspace/01-finance/comptable/rapports/2026-12-26-rapport.md",
      }),
    );
    expect(scan.snapshot.syntheses).toEqual({
      count: 2,
      items: ["SYN-002.md", "SYN-001.md"],
    });
    expect(scan.snapshot.journal).toEqual({
      lines: 2,
      lastEntryAt: "2026-12-26T09:00:00.000Z",
    });
    expect(scan.snapshot.decisions).toEqual({
      count: 1,
      latest: "2026-12-26-validation-V-2026-001.md",
    });
    expect(scan.snapshot.automations).toEqual([{ id: "auto-1", name: "Veille", status: "active" }]);
    expect(scan.snapshot.mcp).toEqual([{ name: "zoho", status: "connected" }]);

    expect(scan.requests.map((request) => request.id)).toEqual(["V-2026-001", "T-1", "T-2"]);
    expect(scan.requests[0]).toMatchObject({
      id: "V-2026-001",
      title: "Valider la dépense fictive",
      category: "validation",
      priority: "N1",
      sourceFile: "workspace/99-validations/demandes/V-2026-001.md",
      metadata: expect.objectContaining({
        source: "validation",
        demandeur: "direction/finance",
        mission: "M-2026-001",
        niveau: "N1",
      }),
    });
    expect(scan.requests[1]).toMatchObject({
      id: "T-1",
      title: "Payer le fournisseur fictif",
      category: "fondateur",
      priority: "N2",
      metadata: expect.objectContaining({ source: "tache-fondateur", type: "paiement" }),
    });
    expect(scan.requests[1]?.description).toContain("Confirmer le paiement");
    // Le doublon de plan.json ne remplace pas la tâche du flux principal.
    expect(scan.requests[1]?.title).toBe("Payer le fournisseur fictif");
    expect(scan.requests[2]).toMatchObject({
      id: "T-2",
      title: "Relancer la banque",
      metadata: expect.objectContaining({ source: "plan" }),
    });
    // Aucune décision JSON sous 99-validations n'est prise en compte.
    expect(scan.requests.some((request) => request.id === "V-2026-001.json")).toBe(false);
  });

  it("parse une demande de validation Markdown", () => {
    const request = parseDemandeFile(
      "V-2027-042.md",
      "# Titre\n\n**Niveau** : N2\n**Demandeur** : direction/cto\n",
    );
    expect(request).toMatchObject({
      id: "V-2027-042",
      title: "Titre",
      priority: "N2",
      sourceFile: "workspace/99-validations/demandes/V-2027-042.md",
    });
  });

  it("écrit une décision Markdown uniquement dans workspace/90-partage/decisions/", async () => {
    const relative = await writeDecisionFile(
      root,
      "2026-12-26-validation-V-2026-001.md",
      "# Décision du fondateur\n\nApprouvé.\n",
    );
    expect(relative).toBe("workspace/90-partage/decisions/2026-12-26-validation-V-2026-001.md");
    const content = await readFile(join(root, relative), "utf8");
    expect(content).toContain("Approuvé.");

    // Jamais d'écrasement.
    await expect(
      writeDecisionFile(root, "2026-12-26-validation-V-2026-001.md", "# Autre"),
    ).rejects.toThrow(/existe déjà/);
    expect(await readFile(join(root, relative), "utf8")).toContain("Approuvé.");
  });

  it("refuse tout nom ou chemin hors du dossier de décisions partagé", async () => {
    const refused = [
      "../99-validations/decisions/V-2026-001.md",
      "../../evil.md",
      "sous-dossier/decision.md",
      "decision.json",
      "decision.txt",
      "decision",
      ".cache.md",
      "",
    ];
    for (const name of refused) {
      await expect(writeDecisionFile(root, name, "# Décision"), name).rejects.toThrow(
        /refusé|nom/i,
      );
    }
    await expect(writeDecisionFile(root, "vide.md", "   \n")).rejects.toThrow(/vide/);
    // Rien n'a été créé hors du dossier autorisé.
    expect(existsSync(join(root, "workspace/99-validations/decisions"))).toBe(false);
    expect(existsSync(join(root, "evil.md"))).toBe(false);
  });

  it("refuse d'écrire si le dossier primeo-ai-team est invalide", async () => {
    const empty = await mkdtemp(join(tmpdir(), "primeo-vide-"));
    try {
      await expect(writeDecisionFile(empty, "decision.md", "# Décision")).rejects.toThrow(
        /introuvable ou invalide/,
      );
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});

describe("agents OpenCode — périmètre des 26 agents PRIMEO", () => {
  it("ne garde que DG IA, 7 directions et 18 opérationnels (hors cachés et internes)", () => {
    const raw = [
      { id: "build", name: "build", description: "Outil interne" },
      { id: "explore", name: "explore", description: "Outil interne" },
      { id: "fondateur", name: "fondateur", description: "Fondateur — hors équipe" },
      { id: "dg-ia", name: "dg-ia", description: "Directeur général IA — orchestre" },
      { id: "direction/cachee", name: "cachee", description: "X", hidden: true },
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `direction/dir-${i + 1}`,
        name: `dir-${i + 1}`,
        description: `Directeur test ${i + 1} — description`,
      })),
      ...Array.from({ length: 18 }, (_, i) => ({
        id: `operationnel/agent-${String(i + 1).padStart(2, "0")}`,
        name: `agent-${i + 1}`,
        description: `Agent opérationnel ${i + 1} — description`,
      })),
    ];
    const mapped = mapOpenCodeAgents(raw);
    expect(mapped).toHaveLength(26);
    expect(mapped.filter((agent) => agent.role === "dg")).toHaveLength(1);
    expect(mapped.filter((agent) => agent.role === "direction")).toHaveLength(7);
    expect(mapped.filter((agent) => agent.role === "operationnel")).toHaveLength(18);

    expect(mapped[0]).toMatchObject({
      opencodeId: "dg-ia",
      displayName: "DG IA",
      role: "dg",
      isPrimary: true,
      direction: null,
    });
    expect(mapped.filter((agent) => agent.isPrimary)).toHaveLength(1);
    expect(mapped[1]).toMatchObject({
      opencodeId: "direction/dir-1",
      displayName: "Directeur test 1",
      role: "direction",
      direction: "dir-1",
    });
    expect(mapped.at(-1)).toMatchObject({
      role: "operationnel",
      direction: null,
      sortOrder: 25,
    });
    expect(mapped.some((agent) => agent.opencodeId === "fondateur")).toBe(false);
  });

  it("rattache les agents opérationnels à leur direction réelle, dont le Graphiste au marketing", () => {
    const mapped = mapOpenCodeAgents([
      {
        id: "operationnel/graphiste-motion-designer",
        name: "graphiste-motion-designer",
        description: "Graphiste & Motion Designer IA — sous l'autorité du directeur marketing",
      },
      { id: "operationnel/developpeur", name: "developpeur", description: "Développeur IA — CTO" },
      { id: "operationnel/juriste-fiscaliste", name: "juriste-fiscaliste", description: "Juriste & Fiscaliste IA — DAF" },
    ]);
    const graphiste = mapped.find((a) => a.opencodeId === "operationnel/graphiste-motion-designer");
    expect(graphiste).toMatchObject({
      role: "operationnel",
      direction: "marketing",
      metadata: { department: "marketing", supervisor: "direction/marketing" },
    });
    expect(mapped.find((a) => a.opencodeId === "operationnel/developpeur")?.direction).toBe("cto");
    expect(mapped.find((a) => a.opencodeId === "operationnel/juriste-fiscaliste")).toMatchObject({
      role: "operationnel",
      direction: "daf",
      metadata: { department: "daf", supervisor: "direction/daf" },
    });
  });
});

describe("découverte locale OpenCode", () => {
  it("n'accepte que la boucle locale", () => {
    expect(assertLoopbackUrl("http://127.0.0.1:49374/api/whatever")).toBe("http://127.0.0.1:49374");
    expect(assertLoopbackUrl("http://localhost:4096")).toBe("http://localhost:4096");
    expect(assertLoopbackUrl("http://[::1]:4096")).toBe("http://[::1]:4096");
    expect(() => assertLoopbackUrl("https://opencode.exemple.fr")).toThrow(/boucle locale/);
    expect(() => assertLoopbackUrl("http://192.168.1.20:4096")).toThrow(/boucle locale/);
    expect(() => assertLoopbackUrl("ftp://127.0.0.1:4096")).toThrow(/protocole/);
    expect(() => assertLoopbackUrl("pas une url")).toThrow(/invalide/);
  });

  it("lit le mot de passe du service OpenCode dans service.json", async () => {
    const home = await mkdtemp(join(tmpdir(), "primeo-home-"));
    try {
      expect(readOpenCodePassword(home)).toBeNull();
      await put(
        home,
        ".config/opencode/service.json",
        JSON.stringify({ password: "secret-local" }),
      );
      expect(readOpenCodePassword(home)).toBe("secret-local");
      await put(home, ".config/opencode/service.json", "{invalide");
      expect(readOpenCodePassword(home)).toBeNull();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});
