import type { Agent } from "@primeo/shared";
import type { InvocationPorts } from "../invocation/invoke";
import { resolveAgentModel } from "../invocation/model";

const TITLE_SYSTEM =
  "Tu génères des titres de conversation. Réponds UNIQUEMENT par le titre : 3 à 7 mots, en français, " +
  "sans guillemets, sans point final, sans préambule.";

/** Nettoie la sortie du modèle : une ligne, sans guillemets ni mise en forme, 80 caractères au plus. */
export function sanitizeTitle(raw: string): string | null {
  const line = raw
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (!line) return null;
  const clean = line
    .replace(/^(titre\s*:\s*)/i, "")
    .replace(/^[#>*\-\s"«“'`]+/, "")
    .replace(/["»”'`*.\s]+$/, "")
    .trim();
  return clean.length >= 2 ? clean.slice(0, 80) : null;
}

/**
 * Titre automatique d'une conversation, à partir du premier échange. Ne fait rien (et ne coûte rien)
 * si le PDG a choisi son titre : la base refuse d'écraser un titre manuel. Un échec n'est jamais
 * bloquant : la conversation garde son titre provisoire.
 */
export async function titleConversation(
  ports: InvocationPorts,
  input: { agent: Agent; conversationId: string; userText: string; replyText: string },
): Promise<string | null> {
  const { agent } = input;
  const resolved = resolveAgentModel(ports.engine, agent);
  if (!resolved) return null;
  const model = resolved.model;
  const started = Date.now();
  try {
    const result = await ports.engine.generate({
      model,
      system: TITLE_SYSTEM,
      messages: [
        {
          role: "user",
          content: `Demande du PDG :\n${input.userText.slice(0, 1500)}\n\nRéponse :\n${input.replyText.slice(0, 1500)}`,
        },
      ],
      maxOutputTokens: 40,
    });
    await ports.runtime.recordUsage({
      agentId: agent.id,
      missionId: null,
      provider: result.provider,
      model: result.model,
      operation: "conversation_title",
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: result.latencyMs,
      succeeded: true,
    });
    const title = sanitizeTitle(result.text);
    if (!title) return null;
    return (await ports.runtime.setGeneratedTitle(input.conversationId, title)) ? title : null;
  } catch {
    await ports.runtime
      .recordUsage({
        agentId: agent.id,
        missionId: null,
        provider: agent.modelProvider,
        model: agent.modelName,
        operation: "conversation_title",
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Date.now() - started,
        succeeded: false,
        errorCode: "title_failed",
      })
      .catch(() => undefined);
    return null;
  }
}
