/**
 * Réglages du mécanisme de mémoire. Les valeurs par défaut conviennent à un modèle à fenêtre
 * large : le contexte mémoire reste sous `contextBudgetTokens`, très en deçà de la fenêtre.
 */
export interface MemoryPolicy {
  /** Part de la fenêtre réservée à la mémoire lors d'un appel au modèle. */
  contextBudgetTokens: number;
  /** La compaction se déclenche quand les entrées brutes dépassent ce volume… */
  triggerTokens: number;
  /** …ou ce nombre d'entrées. */
  triggerEntries: number;
  /** Les N entrées brutes les plus récentes ne sont jamais résumées (contexte immédiat). */
  keepRecentEntries: number;
  /** Plafond de texte envoyé au résumeur en une passe (la compaction se fait par lots). */
  maxSourceTokensPerRun: number;
  /** Au-delà de ce nombre de résumés vivants, les plus anciens sont fusionnés (résumé de résumés). */
  maxLiveSummaries: number;
}

export const DEFAULT_MEMORY_POLICY: MemoryPolicy = {
  contextBudgetTokens: 6000,
  triggerTokens: 8000,
  triggerEntries: 60,
  keepRecentEntries: 15,
  maxSourceTokensPerRun: 12000,
  maxLiveSummaries: 6,
};
