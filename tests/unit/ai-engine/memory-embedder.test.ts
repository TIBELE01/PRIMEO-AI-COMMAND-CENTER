import {
  chunkText,
  cosineSimilarity,
  EMBEDDING_DIMENSIONS,
  HashingEmbedder,
  toVectorLiteral,
  tokenize,
} from "@primeo/ai-engine";
import { describe, expect, it } from "vitest";

const embedder = new HashingEmbedder();

describe("embedder lexical (mémoire longue durée)", () => {
  it("produit des vecteurs normalisés de 384 dimensions, déterministes", () => {
    const a = embedder.embed("Relancer les factures impayées du trimestre");
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(embedder.embed("Relancer les factures impayées du trimestre")).toEqual(a);
    const norm = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0));
    expect(norm).toBeCloseTo(1, 3);
  });

  it("un texte vide donne le vecteur nul sans planter", () => {
    const v = embedder.embed("   ");
    expect(v.every((x) => x === 0)).toBe(true);
    expect(cosineSimilarity(v, embedder.embed("budget"))).toBe(0);
  });

  it("classe le texte pertinent devant le hors-sujet, malgré accents et pluriels", () => {
    const query = embedder.embed("factures impayées clients");
    const relevant = embedder.embed("Le client n'a pas réglé sa facture impayée depuis mars.");
    const unrelated = embedder.embed("Planning des vacances de l'équipe technique en août.");
    expect(cosineSimilarity(query, relevant)).toBeGreaterThan(cosineSimilarity(query, unrelated));
    expect(
      cosineSimilarity(embedder.embed("réunion équipe"), embedder.embed("reunion equipe")),
    ).toBeGreaterThan(0.9);
  });

  it("tokenize retire la ponctuation et les mots vides", () => {
    const tokens = tokenize("Le budget, de l'année !");
    expect(tokens.join(" ")).toContain("budget");
    expect(tokens).not.toContain("le");
  });

  it("toVectorLiteral respecte le format pgvector", () => {
    expect(toVectorLiteral([0.1, -0.2, 0])).toBe("[0.1,-0.2,0]");
  });
});

describe("découpage en fragments", () => {
  it("un texte vide ne donne aucun fragment", () => {
    expect(chunkText("  \n ")).toEqual([]);
  });

  it("un texte court tient en un seul fragment", () => {
    expect(chunkText("Bonjour le monde.")).toEqual([{ index: 0, content: "Bonjour le monde." }]);
  });

  it("coupe un long texte en fragments bornés, indexés, avec reprise", () => {
    const text = Array.from({ length: 80 }, (_, i) => `Phrase numéro ${i} du document.`).join(" ");
    const chunks = chunkText(text, { maxChars: 300, overlapChars: 50 });
    expect(chunks.length).toBeGreaterThan(3);
    chunks.forEach((chunk, i) => {
      expect(chunk.index).toBe(i);
      expect(chunk.content.length).toBeLessThanOrEqual(300);
    });
  });

  it("plafonne le nombre de fragments d'une source géante", () => {
    const text = "mot ".repeat(50_000);
    expect(chunkText(text, { maxChars: 500, maxChunks: 5 })).toHaveLength(5);
  });
});
