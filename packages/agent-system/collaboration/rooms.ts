import { AppError, type Agent, type StreamEvent, type TurnResult } from "@primeo/shared";
import {
  invokeAgent,
  type InvocationOptions,
  type InvocationOutcome,
  type InvocationPorts,
  type InvocationRoom,
  type InvokeEvent,
  type RoomPeer,
} from "../invocation/invoke";
import { createConsultHandler } from "./consult";

/** Récepteur des événements de flux (SSE) : chaque événement est déjà « tagué » par directeur. */
export type EventSink = (event: StreamEvent) => void;

export type RoomKind = "mission" | "group" | "meeting";

export interface RoomContext {
  conversationId: string;
  missionId: string | null;
  kind: RoomKind;
  /** Directeurs présents (actifs), dans l'ordre d'arrivée. */
  agents: Agent[];
}

const peerOf = (agent: Agent): RoomPeer => ({
  agentId: agent.id,
  slug: agent.slug,
  displayName: agent.displayName,
  title: agent.title,
  departmentName: agent.departmentName,
});

export const peersFor = (agents: readonly Agent[], self: Agent): RoomPeer[] =>
  agents.filter((agent) => agent.id !== self.id).map(peerOf);

export const toTurnResult = (outcome: InvocationOutcome): TurnResult => ({
  messageId: outcome.messageId,
  reply: outcome.reply,
  model: outcome.model,
  finishReason: outcome.finishReason,
  rounds: outcome.rounds,
  usage: outcome.usage,
  durationMs: outcome.durationMs,
  toolCalls: outcome.toolCalls,
  skipped: outcome.skipped,
});

/** Une prise de parole : événements tagués, erreur isolée (les autres directeurs continuent). */
export async function runTurn(
  ports: InvocationPorts,
  context: RoomContext,
  agent: Agent,
  room: Pick<InvocationRoom, "instruction" | "replyTo" | "allowPass" | "messageKind"> & {
    withConsult?: boolean;
  },
  emit: EventSink,
  options: InvocationOptions = {},
): Promise<InvocationOutcome | null> {
  emit({ type: "turn_start", agentId: agent.id, agentName: agent.displayName });
  const peers = peersFor(context.agents, agent);
  const consult = room.withConsult
    ? createConsultHandler(ports, {
        from: agent,
        conversationId: context.conversationId,
        missionId: context.missionId,
        peers: context.agents,
        replyTo: room.replyTo,
        emit,
        ...(options.signal ? { signal: options.signal } : {}),
      })
    : undefined;
  try {
    const outcome = await invokeAgent(
      ports,
      {
        agentId: agent.id,
        conversationId: context.conversationId,
        ...(context.missionId ? { missionId: context.missionId } : {}),
        room: {
          kind: context.kind,
          peers,
          ...(room.instruction ? { instruction: room.instruction } : {}),
          ...(room.replyTo ? { replyTo: room.replyTo } : {}),
          ...(room.allowPass ? { allowPass: true } : {}),
          ...(room.messageKind ? { messageKind: room.messageKind } : {}),
          ...(consult ? { consult } : {}),
        },
      },
      {
        ...options,
        onEvent: (event: InvokeEvent) => {
          if (event.type === "delta") emit({ type: "delta", agentId: agent.id, text: event.text });
          else if (event.type === "round")
            emit({ type: "round", agentId: agent.id, round: event.round });
          else if (event.type === "tool")
            emit({ type: "tool", agentId: agent.id, report: event.report });
        },
      },
    );
    emit({ type: "turn_end", agentId: agent.id, result: toTurnResult(outcome) });
    return outcome;
  } catch (error) {
    emit({
      type: "error",
      agentId: agent.id,
      code: error instanceof AppError ? error.code : "internal_error",
      message:
        error instanceof AppError
          ? error.userMessage
          : "Cet agent n'a pas pu répondre. Réessayez dans un instant.",
    });
    return null;
  }
}

/**
 * Mission multi-directeurs : tous les directeurs répondent EN MÊME TEMPS à la même demande, chacun
 * selon son périmètre. Un directeur en échec n'empêche pas les autres de répondre.
 */
export async function runParallelRound(
  ports: InvocationPorts,
  context: RoomContext,
  trigger: { replyTo: string; instruction?: string },
  emit: EventSink,
  options: InvocationOptions = {},
): Promise<InvocationOutcome[]> {
  const results = await Promise.all(
    context.agents.map((agent) =>
      runTurn(
        ports,
        context,
        agent,
        {
          replyTo: trigger.replyTo,
          ...(trigger.instruction ? { instruction: trigger.instruction } : {}),
          withConsult: true,
        },
        emit,
        options,
      ),
    ),
  );
  return results.filter((outcome): outcome is InvocationOutcome => outcome !== null);
}

/**
 * Réunion : tour de parole séquentiel. Chaque directeur voit ce que les précédents viennent de dire
 * et peut passer son tour (« PASS », rien d'enregistré). Si le PDG cite des directeurs (`mentions`,
 * slugs), eux seuls sont sollicités, dans l'ordre cité.
 */
export async function runSequentialRound(
  ports: InvocationPorts,
  context: RoomContext,
  trigger: { replyTo?: string; instruction?: string; mentions?: readonly string[] },
  emit: EventSink,
  options: InvocationOptions = {},
): Promise<InvocationOutcome[]> {
  const mentioned = (trigger.mentions ?? [])
    .map((slug) => context.agents.find((agent) => agent.slug === slug))
    .filter((agent): agent is Agent => agent !== undefined);
  const speakers = mentioned.length > 0 ? mentioned : context.agents;
  const done: InvocationOutcome[] = [];
  for (const agent of speakers) {
    if (options.signal?.aborted) break;
    const outcome = await runTurn(
      ports,
      context,
      agent,
      {
        ...(trigger.replyTo ? { replyTo: trigger.replyTo } : {}),
        ...(trigger.instruction ? { instruction: trigger.instruction } : {}),
        // Cité nommément, le directeur répond ; sinon il choisit de parler ou non.
        allowPass: mentioned.length === 0,
        withConsult: false,
      },
      emit,
      options,
    );
    if (outcome) done.push(outcome);
  }
  return done;
}

export const CONSOLIDATION_INSTRUCTION =
  "Consolide les réponses des directeurs ci-dessus en une synthèse pour le PDG : 1) points d'accord, " +
  "2) divergences ou risques, 3) recommandation argumentée, 4) prochaines étapes avec un responsable. " +
  "Reste factuel, n'invente rien qui ne figure pas dans leurs réponses ou tes données.";

/** Synthèse : le directeur pilote consolide les réponses de la salle dans un message dédié. */
export async function runConsolidation(
  ports: InvocationPorts,
  context: RoomContext,
  lead: Agent,
  instruction: string | undefined,
  emit: EventSink,
  options: InvocationOptions = {},
): Promise<InvocationOutcome | null> {
  return runTurn(
    ports,
    context,
    lead,
    {
      instruction: instruction
        ? `${CONSOLIDATION_INSTRUCTION}\nPrécision du PDG : ${instruction}`
        : CONSOLIDATION_INSTRUCTION,
      messageKind: "synthesis",
    },
    emit,
    options,
  );
}
