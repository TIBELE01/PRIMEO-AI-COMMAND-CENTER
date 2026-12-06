/**
 * Vectorisation locale et déterministe du texte (mémoire longue durée).
 *
 * Aucun appel réseau, aucun coût : le texte est normalisé (minuscules, accents retirés, mots vides
 * français écartés, racinisation légère), puis projeté par « feature hashing » signé dans un espace de
 * 384 dimensions (mots, paires de mots et trigrammes de caractères), et normalisé en norme 1.
 *
 * HONNÊTETÉ : ce n'est PAS un modèle neuronal. Deux textes sont proches s'ils partagent du vocabulaire
 * (y compris des formes voisines : « livrables » ≈ « livrable », « facturer » ≈ « facture »), pas
 * parce qu'ils expriment la même idée avec d'autres mots. L'interface `Embedder` permet de brancher un
 * vrai modèle d'embeddings sans toucher au reste (il suffit de garder 384 dimensions, ou d'adapter la
 * colonne `knowledge_chunks.embedding`).
 */
export interface Embedder {
  readonly dimensions: number;
  readonly name: string;
  embed(text: string): number[];
}

export const EMBEDDING_DIMENSIONS = 384;

const STOP_WORDS = new Set(
  (
    "a ai aie aient ait as au aux avec avoir c ce ces cet cette ceci cela celui ceux d dans de des du elle elles en " +
    "es est et etaient etait etant ete etre eu eux il ils j je l la le les leur leurs lui m ma mais me meme mes moi " +
    "mon n ne nos notre nous on ont ou par pas pour qu que quel quelle quels qui s sa sans se ses si son sont sur t " +
    "ta te tes toi ton tu un une vos votre vous y"
  ).split(" "),
);

/** Minuscules, sans accents, lettres et chiffres seulement. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae");
}

/** Racinisation française légère : retire pluriels, féminins et suffixes verbaux courants. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 5) {
    for (const suffix of [
      "ements",
      "ement",
      "ations",
      "ation",
      "ables",
      "able",
      "ments",
      "ment",
      "eurs",
      "eur",
      "ions",
      "ion",
      "ent",
      "es",
      "er",
      "ez",
      "s",
      "e",
    ]) {
      if (w.endsWith(suffix) && w.length - suffix.length >= 4) {
        w = w.slice(0, -suffix.length);
        break;
      }
    }
  } else if (w.length > 3 && (w.endsWith("s") || w.endsWith("x"))) {
    w = w.slice(0, -1);
  }
  return w;
}

export function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
    .map(stem);
}

/** FNV-1a 32 bits. */
function hash(value: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export class HashingEmbedder implements Embedder {
  readonly dimensions = EMBEDDING_DIMENSIONS;
  readonly name = "hashing-fr-384";

  embed(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    const add = (feature: string, weight: number): void => {
      const index = hash(feature, 0) % this.dimensions;
      const sign = (hash(feature, 0x9e3779b9) & 1) === 0 ? 1 : -1;
      vector[index] = (vector[index] ?? 0) + sign * weight;
    };
    const tokens = tokenize(text);
    for (const token of tokens) {
      add(`w:${token}`, 1);
      // Trigrammes de caractères : rapprochent les formes voisines et résistent aux fautes de frappe.
      const padded = `^${token}$`;
      for (let i = 0; i + 3 <= padded.length; i += 1) add(`c:${padded.slice(i, i + 3)}`, 0.35);
    }
    for (let i = 0; i + 1 < tokens.length; i += 1) add(`b:${tokens[i]}_${tokens[i + 1]}`, 0.6);
    let norm = 0;
    for (const value of vector) norm += value * value;
    norm = Math.sqrt(norm);
    return norm === 0 ? vector : vector.map((value) => Number((value / norm).toFixed(6)));
  }
}

/** Représentation texte attendue par pgvector : « [0.1,0.2,…] ». */
export function toVectorLiteral(vector: readonly number[]): string {
  return `[${vector.join(",")}]`;
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    na += (a[i] ?? 0) ** 2;
    nb += (b[i] ?? 0) ** 2;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
