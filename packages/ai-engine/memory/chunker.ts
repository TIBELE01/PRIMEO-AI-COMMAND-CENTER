export interface Chunk {
  index: number;
  content: string;
}

export interface ChunkOptions {
  /** Taille cible d'un fragment, en caractères (≈ 250 jetons à 1 200). */
  maxChars?: number;
  /** Reprise de fin du fragment précédent, pour ne pas couper une idée en deux. */
  overlapChars?: number;
  /** Plafond de fragments par source (le reste est ignoré : une source géante ne doit pas saturer l'index). */
  maxChunks?: number;
}

/**
 * Découpe un texte en fragments : on coupe de préférence aux sauts de ligne, puis aux fins de phrase,
 * en dernier recours au milieu d'un mot. Chaque fragment reprend la fin du précédent (chevauchement).
 */
export function chunkText(text: string, options: ChunkOptions = {}): Chunk[] {
  const maxChars = options.maxChars ?? 1200;
  const overlap = Math.min(options.overlapChars ?? 150, Math.floor(maxChars / 3));
  const maxChunks = options.maxChunks ?? 40;
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (clean.length === 0) return [];
  const chunks: Chunk[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < maxChunks) {
    let end = Math.min(start + maxChars, clean.length);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const breaks = [
        window.lastIndexOf("\n\n"),
        window.lastIndexOf("\n"),
        window.lastIndexOf(". "),
      ];
      const best = breaks.find((position) => position > maxChars * 0.5);
      if (best !== undefined) end = start + best + 1;
    }
    const content = clean.slice(start, end).trim();
    if (content.length > 0) chunks.push({ index: chunks.length, content });
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}
