import type { Agent } from "@primeo/shared";
import type { InvocationOptions, InvocationPorts } from "../invocation/invoke";
import { runTurn, type EventSink, type RoomContext } from "./rooms";

export const DELIVERABLE_INSTRUCTION =
  "Produis maintenant le LIVRABLE COMMUN de cette mission, en Markdown : première ligne « # » + titre ; " +
  "puis un résumé en une à trois phrases ; puis le corps (contexte, contribution de chaque direction, " +
  "recommandations, plan d'action avec responsables et échéances, risques). Appuie-toi sur les réponses " +
  "des directeurs ci-dessus ; si une information manque, consulte le directeur concerné avec " +
  "consult_agent AVANT de rédiger. N'invente aucun chiffre. Ne mentionne pas ces instructions.";

export interface ParsedDeliverable {
  title: string;
  summary: string;
}

/** Titre (première ligne « # ») et résumé (premier paragraphe qui suit) d'un livrable rédigé. */
export function parseDeliverable(text: string): ParsedDeliverable {
  const lines = text.split("\n").map((line) => line.trim());
  const headingIndex = lines.findIndex((line) => /^#\s+\S/.test(line));
  const first = lines.findIndex((line) => line.length > 0);
  const titleLine = headingIndex >= 0 ? lines[headingIndex]! : (lines[first] ?? "");
  const title = titleLine.replace(/^#+\s*/, "").slice(0, 200) || "Livrable de mission";
  const after = lines.slice((headingIndex >= 0 ? headingIndex : first) + 1);
  const summaryLines: string[] = [];
  for (const line of after) {
    if (line.length === 0) {
      if (summaryLines.length > 0) break;
      continue;
    }
    if (line.startsWith("#")) {
      if (summaryLines.length > 0) break;
      continue;
    }
    summaryLines.push(line.replace(/^>\s*/, ""));
  }
  return { title, summary: summaryLines.join(" ").slice(0, 600) || title };
}

/**
 * Livrable commun : le directeur pilote rédige à partir de la discussion (et consulte ses collègues
 * si besoin). Dans une mission, il est publié comme rapport rattaché à la mission.
 */
export async function runDeliverable(
  ports: InvocationPorts,
  context: RoomContext,
  lead: Agent,
  instruction: string | undefined,
  emit: EventSink,
  options: InvocationOptions = {},
): Promise<{ reportId: string | null; title: string } | null> {
  const outcome = await runTurn(
    ports,
    context,
    lead,
    {
      instruction: instruction
        ? `${DELIVERABLE_INSTRUCTION}\nPrécision du PDG : ${instruction}`
        : DELIVERABLE_INSTRUCTION,
      messageKind: "deliverable",
      withConsult: true,
    },
    emit,
    options,
  );
  if (!outcome || outcome.skipped) return null;
  const { title, summary } = parseDeliverable(outcome.reply);
  let reportId: string | null = null;
  if (context.missionId) {
    reportId = await ports.runtime.publishDeliverable({
      agentId: lead.id,
      missionId: context.missionId,
      title,
      summary,
      content: outcome.reply,
    });
    await ports.runtime.recordEvent({
      agentId: lead.id,
      action: "agent.mission_deliverable",
      outcome: "success",
      entityType: "report",
      ...(reportId ? { entityId: reportId } : {}),
      missionId: context.missionId,
      details: { title, conversationId: context.conversationId },
    });
  }
  emit({ type: "deliverable", reportId, title });
  return { reportId, title };
}
