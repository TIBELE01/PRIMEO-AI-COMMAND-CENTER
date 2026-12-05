import { describe, expect, it } from "vitest";
import {
  BUILTIN_MESSAGE_TEMPLATES,
  conversationOrganizeSchema,
  csvCell,
  editMessageRequestSchema,
  fillTemplate,
  folderCreateSchema,
  messageSearchQuerySchema,
  messageTemplateCreateSchema,
  templateVariables,
  toCsv,
} from "@primeo/shared";

describe("Modèles de messages : variables", () => {
  it("liste les variables dans l'ordre, sans doublon, espaces tolérés", () => {
    expect(templateVariables("Point sur {{mission}} pour {{ semaine }} et {{mission}}")).toEqual([
      "mission",
      "semaine",
    ]);
    expect(templateVariables("Aucune variable")).toEqual([]);
  });

  it("remplit les variables renseignées et laisse les autres visibles", () => {
    expect(fillTemplate("Rapport {{périmètre}} du {{semaine}}", { périmètre: "Finance " })).toBe(
      "Rapport Finance du {{semaine}}",
    );
    expect(fillTemplate("{{a}}", { a: "   " })).toBe("{{a}}");
  });

  it("les modèles intégrés ont des raccourcis uniques et valides", () => {
    const shortcuts = BUILTIN_MESSAGE_TEMPLATES.map((template) => template.shortcut);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    for (const template of BUILTIN_MESSAGE_TEMPLATES) {
      expect(messageTemplateCreateSchema.safeParse({ ...template }).success).toBe(true);
    }
    expect(BUILTIN_MESSAGE_TEMPLATES.map((t) => t.title)).toEqual(
      expect.arrayContaining([
        "Rapport hebdomadaire",
        "Point sur une mission",
        "Demande d'analyse",
      ]),
    );
  });

  it("valide le raccourci et normalise sa casse", () => {
    expect(
      messageTemplateCreateSchema.parse({ title: "T", body: "B", shortcut: " Hebdo " }).shortcut,
    ).toBe("hebdo");
    expect(
      messageTemplateCreateSchema.safeParse({ title: "T", body: "B", shortcut: "pas bon" }).success,
    ).toBe(false);
    expect(messageTemplateCreateSchema.safeParse({ title: " ", body: "B" }).success).toBe(false);
  });
});

describe("Recherche, dossiers, édition : schémas", () => {
  it("recherche : mot-clé facultatif mais d'au moins 2 caractères, période cohérente, plafonds", () => {
    expect(messageSearchQuerySchema.parse({}).sort).toBe("relevance");
    expect(messageSearchQuerySchema.safeParse({ q: "a" }).success).toBe(false);
    expect(
      messageSearchQuerySchema.safeParse({
        from: "2027-02-01T00:00:00Z",
        to: "2027-01-01T00:00:00Z",
      }).success,
    ).toBe(false);
    expect(messageSearchQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
    expect(messageSearchQuerySchema.safeParse({ type: "autre" }).success).toBe(false);
    expect(messageSearchQuerySchema.parse({ type: "decision", limit: "5" }).limit).toBe(5);
  });

  it("dossiers et classement", () => {
    expect(folderCreateSchema.parse({ name: " Finance Q1 " })).toEqual({
      name: "Finance Q1",
      color: "blue",
    });
    expect(folderCreateSchema.safeParse({ name: "" }).success).toBe(false);
    expect(conversationOrganizeSchema.safeParse({}).success).toBe(false);
    expect(conversationOrganizeSchema.safeParse({ folderId: null }).success).toBe(true);
    expect(conversationOrganizeSchema.safeParse({ pinned: true }).success).toBe(true);
  });

  it("édition : identifiant de message et texte non vide", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(editMessageRequestSchema.safeParse({ messageId: id, message: "  " }).success).toBe(
      false,
    );
    expect(editMessageRequestSchema.safeParse({ messageId: "x", message: "ok" }).success).toBe(
      false,
    );
    expect(editMessageRequestSchema.safeParse({ messageId: id, message: "ok" }).success).toBe(true);
  });
});

describe("Export CSV", () => {
  it("échappe guillemets, séparateurs et retours à la ligne", () => {
    expect(csvCell('Il a dit "oui"; puis\nnon')).toBe('"Il a dit ""oui""; puis\nnon"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(12)).toBe("12");
  });

  it("neutralise les formules de tableur", () => {
    for (const dangerous of ["=1+1", "+33 1", "-2", "@SUM(A1)", "\tx"]) {
      expect(csvCell(dangerous).startsWith("'") || csvCell(dangerous).startsWith("\"'")).toBe(true);
    }
  });

  it("commence par un BOM UTF-8 et sépare par « ; » avec des fins de ligne CRLF", () => {
    const csv = toCsv(["A", "B"], [["é", 1]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toBe("﻿A;B\r\né;1\r\n");
  });
});
