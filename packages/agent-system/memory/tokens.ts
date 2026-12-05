/** Estimation prudente du nombre de jetons (≈ 3,5 caractères par jeton en français). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5) + 4;
}
