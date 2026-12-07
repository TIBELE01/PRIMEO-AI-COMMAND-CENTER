import { HashingEmbedder, toVectorLiteral, type Embedder } from "@primeo/ai-engine";
import type { AgentRuntimeStore } from "@primeo/integrations/supabase";
import type { BudgetGuard, KnowledgePort } from "./invoke";
import type { OutputGuard, SafeguardPort } from "./safeguards";
import {
  resolveSettings,
  safeExcerpt,
  validateOutput,
  type OutputRuleSettings,
} from "../validation";
import type { BlockerKind, ExchangeKind, ToolServices } from "../tools/types";

/** Plafond de mise en cache du budget : un appel SQL toutes les 30 s au plus par processus. */
const BUDGET_CACHE_MS = 30_000;
/** Les réglages des contrôles de sortie sont relus au plus toutes les 15 s. */
const RULES_CACHE_MS = 15_000;

/**
 * Branche les capacités P56–P60 sur le magasin d'exécution : escalade, mémoire longue durée,
 * coordination, réponses du PDG et garde-fou budgétaire. Partagé par l'API et le moteur de fond.
 */
export function createRuntimeExtensions(
  runtime: AgentRuntimeStore,
  embedder: Embedder = new HashingEmbedder(),
): {
  services: Pick<
    ToolServices,
    "raiseBlocker" | "raiseAlert" | "searchKnowledge" | "postMissionExchange"
  >;
  knowledge: KnowledgePort;
  budget: BudgetGuard;
  safeguards: SafeguardPort;
  outputs: OutputGuard;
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
  let rules: { at: number; settings: OutputRuleSettings } | null = null;
  const loadRules = async (): Promise<OutputRuleSettings> => {
    if (rules && Date.now() - rules.at < RULES_CACHE_MS) return rules.settings;
    try {
      rules = { at: Date.now(), settings: resolveSettings(await runtime.outputRules()) };
    } catch {
      // Réglages illisibles : règles par défaut (jamais « pas de contrôle »).
      rules = { at: Date.now() - RULES_CACHE_MS + 5_000, settings: resolveSettings() };
    }
    return rules.settings;
  };
  let cached: { at: number; blocked: boolean; message?: string } | null = null;
  return {
    services: {
      raiseBlocker: (input) => runtime.raiseBlocker({ ...input, kind: input.kind as BlockerKind }),
      raiseAlert: (input) => runtime.raiseAlert(input),
      searchKnowledge: (input) => search(input),
      postMissionExchange: (input) =>
        runtime.postMissionExchange({ ...input, kind: input.kind as ExchangeKind }),
    },
    knowledge: { search: (input) => search(input) },
    safeguards: { check: (input) => runtime.safeguardCheck(input) },
    outputs: {
      async validate(subject, context) {
        const verdict = validateOutput(subject, await loadRules());
        if (verdict.verdict !== "pass") {
          // Le constat est journalisé ; un échec d'écriture ne doit jamais laisser passer un blocage.
          await runtime
            .recordOutputValidation({
              agentId: context.agentId,
              missionId: context.missionId,
              surface: subject.surface,
              subject: subject.subject,
              verdict: verdict.verdict,
              findings: verdict.findings,
              excerpt: safeExcerpt(subject),
            })
            .catch(() => undefined);
        }
        return verdict;
      },
    },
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
