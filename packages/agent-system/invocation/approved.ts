import type { AgentRuntimeStore } from "@primeo/integrations/supabase";
import type { ToolRegistry, ToolGrant } from "../tools/registry";
import type { ToolServices } from "../tools/types";

export interface ApprovedActionPorts {
  registry: ToolRegistry;
  getGrants(agentId: string): Promise<ToolGrant[]>;
  runtime: Pick<AgentRuntimeStore, "claimApprovedAction" | "finishApprovedAction" | "toolJournal">;
  services: ToolServices;
}

export type ApprovedActionResult =
  | { status: "executed"; summary: string }
  | { status: "already_executed"; summary: string }
  | { status: "failed"; summary: string; retryable: boolean };

/**
 * Exécute une action APPROUVÉE par un humain (P63). Garanties :
 *   · la base vérifie avant tout que la demande est approuvée, jamais exécutée, que l'action n'a pas
 *     été altérée (empreinte) et, au niveau 3, qu'une décision humaine motivée existe ;
 *   · l'action passe par l'unique point d'exécution (`ToolRegistry.execute`) : l'agent doit toujours
 *     détenir l'autorisation, les paramètres sont revalidés, le périmètre, la limite de fréquence,
 *     l'interrupteur et une nouvelle simulation s'appliquent comme pour tout appel ;
 *   · le résultat (succès ou échec) est écrit sur la demande, au journal d'activité et au journal
 *     des outils, puis remonte au PDG (notification) et à l'agent (retour de décision).
 */
export async function executeApprovedAction(
  ports: ApprovedActionPorts,
  approvalId: string,
): Promise<ApprovedActionResult> {
  const claim = await ports.runtime.claimApprovedAction(approvalId);
  if (claim.alreadyExecuted) {
    return { status: "already_executed", summary: "Action déjà exécutée." };
  }
  if (!claim.tool) {
    const summary = "Cette demande ne contient pas d'action exécutable.";
    await ports.runtime.finishApprovedAction({ approvalId, ok: false, summary });
    return { status: "failed", summary, retryable: false };
  }

  const grants = await ports.getGrants(claim.agentId);
  const outcome = await ports.registry.execute(
    { id: `approval:${approvalId}`, name: claim.tool, arguments: claim.input, rawArguments: "" },
    grants,
    {
      journal: ports.runtime.toolJournal(),
      agentId: claim.agentId,
      missionId: claim.missionId,
      conversationId: null,
      services: ports.services,
      approval: { approvalId },
    },
  );

  if (outcome.status === "ok") {
    const summary = `${claim.title} : exécutée après approbation.`;
    await ports.runtime.finishApprovedAction({
      approvalId,
      ok: true,
      summary,
      output: outcome.output,
    });
    return { status: "executed", summary };
  }
  const message =
    "message" in outcome ? outcome.message : "L'action n'a pas pu être exécutée après approbation.";
  await ports.runtime.finishApprovedAction({ approvalId, ok: false, summary: message });
  // Refus de périmètre ou d'autorisation : inutile de recommencer ; erreur d'exécution : on retente.
  return { status: "failed", summary: message, retryable: outcome.status === "error" };
}
