import { DEFAULT_ANTHROPIC_MODEL, type AIEngine, type ModelReference } from "@primeo/ai-engine";

/** Modèle utilisé quand on bascule sur un fournisseur autre que celui de l'agent. */
const FALLBACK_MODELS: Record<string, string> = {
  anthropic: DEFAULT_ANTHROPIC_MODEL,
  deepseek: "deepseek-chat",
};

export interface ResolvedModel {
  model: ModelReference;
  /** `true` quand le fournisseur propre à l'agent n'est pas configuré et qu'un autre le remplace. */
  fellBack: boolean;
}

/**
 * Modèle réellement appelé pour un agent. On privilégie celui de l'agent ; si son fournisseur n'a pas
 * de clé sur le serveur, on bascule sur un autre fournisseur configuré plutôt que de bloquer le PDG
 * (le modèle effectivement servi reste affiché sous chaque réponse). `null` : aucun fournisseur utilisable.
 */
export function resolveAgentModel(
  engine: Pick<AIEngine, "isAvailable" | "providerIds">,
  agent: { modelProvider: string; modelName: string },
): ResolvedModel | null {
  const own = `${agent.modelProvider}/${agent.modelName}` as ModelReference;
  if (engine.isAvailable(own)) return { model: own, fellBack: false };
  for (const provider of engine.providerIds) {
    const name = FALLBACK_MODELS[provider];
    if (name) return { model: `${provider}/${name}` as ModelReference, fellBack: true };
  }
  return null;
}
