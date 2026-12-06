import { HashingEmbedder, toVectorLiteral, type Embedder } from "@primeo/ai-engine";
import type { AgentRuntimeStore } from "@primeo/integrations/supabase";
import type { BudgetGuard, KnowledgePort } from "./invoke";
import type { BlockerKind, ExchangeKind, ToolServices } from "../tools/types";

/** Plafond de mise en cache du budget : un appel SQL toutes les 30 s au plus par processus. */
const BUDGET_CACHE_MS = 30_000;

/**
 * Branche les capacités P56–P60 sur le magasin d'exécution : escalade, mémoire longue durée,
 * coordination, réponses du PDG et garde-fou budgétaire. Partagé par l'API et le moteur de fond.
 */
export function createRuntimeExtensions(
  runtime: AgentRuntimeStore,
  embedder: Embedder = new HashingEmbedder(),
): {
  services: Pick<ToolServices, "raiseBlocker" | "searchKnowledge" | "postMissionExchange">;
  knowledge: KnowledgePort;
  budget: BudgetGuard;
} {
  const search = (input: {
    agentId: string | null;
    query: string;
    limit: number;
    types?: string[] | undefined;
  }) =>
    runtime.searchKnowledge({
      ...input,
      embedding: toVectorLiteral(embedder.embed(input.query)),
    });
  let cached: { at: number; blocked: boolean; message?: string } | null = null;
  return {
    services: {
      raiseBlocker: (input) => runtime.raiseBlocker({ ...input, kind: input.kind as BlockerKind }),
      searchKnowledge: (input) => search(input),
      postMissionExchange: (input) =>
        runtime.postMissionExchange({ ...input, kind: input.kind as ExchangeKind }),
    },
    knowledge: { search: (input) => search(input) },
    budget: {
      async check() {
        if (cached && Date.now() - cached.at < BUDGET_CACHE_MS) return cached;
        const status = await runtime.budgetStatus();
        const blocked = status.hardStop && status.exceeded;
        cached = {
          at: Date.now(),
          blocked,
          ...(blocked
            ? {
                message: `Le budget IA du mois (${status.budgetUsd} $) est atteint et l'arrêt strict est activé : les appels au modèle sont suspendus jusqu'au mois prochain ou jusqu'à un nouveau budget.`,
              }
            : {}),
        };
        return cached;
      },
    },
  };
}
