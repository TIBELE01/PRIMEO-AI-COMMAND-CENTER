import type { AIEngine, ModelReference } from "@primeo/ai-engine";
import { MEMORY_KIND_LABELS, MAX_MEMORY_CONTENT, type MemoryEntry } from "@primeo/shared";

/** Produit le texte d'un résumé à partir d'entrées de mémoire. Injectable (tests, autre modèle). */
export interface Summarizer {
  summarize(input: { agentName: string; entries: MemoryEntry[] }): Promise<string>;
}

const SYSTEM_PROMPT = `Tu es le archiviste de la mémoire d'un agent IA d'entreprise. Tu condenses des notes chronologiques en un résumé fidèle, en français.
Règles :
- Conserve en priorité : les DÉCISIONS (avec leur motif), les engagements et échéances, les apprentissages durables, les chiffres et noms propres, les points encore ouverts.
- Supprime : les formules de politesse, les répétitions, les détails périmés ou anecdotiques.
- N'invente rien et n'ajoute aucun conseil : tu ne fais que condenser.
- Format : puces courtes regroupées par thème (Décisions, Missions, Apprentissages, Points ouverts), 1 500 caractères maximum si possible.
- Si l'entrée contient déjà des résumés, fusionne-les sans perdre leurs décisions.`;

export function renderEntriesForSummary(entries: MemoryEntry[]): string {
  return entries
    .map((entry) => {
      const date = entry.createdAt.slice(0, 10);
      const label = MEMORY_KIND_LABELS[entry.kind];
      return `(${date}, ${label}, importance ${entry.importance}) ${entry.content}`;
    })
    .join("\n");
}

/** Résumeur adossé au moteur d'IA : le modèle est celui de l'agent (ou un modèle économique). */
export function createAiSummarizer(
  engine: AIEngine,
  model: ModelReference,
  options: {
    fallbacks?: ModelReference[];
    /** Appelé après chaque génération réussie (suivi de la consommation d'IA). */
    onUsage?: (usage: {
      provider: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    }) => Promise<void> | void;
  } = {},
): Summarizer {
  return {
    async summarize({ agentName, entries }) {
      const result = await engine.generate({
        model,
        ...(options.fallbacks ? { fallbacks: options.fallbacks } : {}),
        system: SYSTEM_PROMPT,
        maxOutputTokens: 1200,
        temperature: 0.2,
        messages: [
          {
            role: "user",
            content: `Mémoire de l'agent « ${agentName} » à condenser (de la plus ancienne à la plus récente) :\n\n${renderEntriesForSummary(entries)}`,
          },
        ],
      });
      // Le suivi de consommation ne doit jamais faire échouer le résumé.
      try {
        await options.onUsage?.({
          provider: result.provider,
          model: result.model,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          latencyMs: result.latencyMs,
        });
      } catch {
        // ignoré : la consommation est une information, pas une condition du résumé
      }
      const text = result.text.trim();
      if (!text) throw new Error("Le modèle a renvoyé un résumé vide.");
      return text.slice(0, MAX_MEMORY_CONTENT);
    },
  };
}
