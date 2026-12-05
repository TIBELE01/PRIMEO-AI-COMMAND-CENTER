import { AppError, type Agent } from "@primeo/shared";
import {
  invokeAgent,
  type InvocationOptions,
  type InvocationPorts,
  type RoomPeer,
} from "../invocation/invoke";
import type { ConsultHandler } from "../tools/types";
import type { EventSink } from "./rooms";

/**
 * Règles d'échange entre agents (voir docs/architecture/agent-collaboration.md) :
 *  1. on ne consulte que les directeurs présents dans la même salle (mission, groupe, réunion) ;
 *  2. jamais soi-même, 3 consultations au plus par réponse, question de 2 000 caractères au plus ;
 *  3. le directeur consulté ne reçoit QUE la question : ni l'historique, ni les outils, ni la
 *     mémoire de l'appelant ; il répond avec son propre périmètre et peut refuser (« REFUS : ») ;
 *  4. profondeur 1 : le directeur consulté ne peut pas consulter à son tour (pas de boucle) ;
 *  5. tout est tracé : la question et la réponse sont des messages de la salle (visibles du PDG),
 *     plus un événement d'activité pour chacun.
 */
export const MAX_CONSULTATIONS = 3;
export const MAX_QUESTION_CHARS = 2000;
const REFUSAL = /^\s*REFUS\b/i;

export function createConsultHandler(
  ports: InvocationPorts,
  context: {
    from: Agent;
    conversationId: string;
    missionId: string | null;
    /** Directeurs de la salle (l'appelant compris). */
    peers: readonly Agent[];
    replyTo?: string | undefined;
    emit: EventSink;
    signal?: AbortSignal;
  },
  options: InvocationOptions = {},
): ConsultHandler {
  let count = 0;
  const { runtime } = ports;
  return async ({ agent: slug, question }) => {
    const target = context.peers.find((peer) => peer.slug === slug);
    const others = context.peers.filter((peer) => peer.id !== context.from.id).map((p) => p.slug);
    if (!target || target.id === context.from.id) {
      throw new Error(
        `« ${slug} » n'est pas un directeur consultable. Participants de cette salle : ${others.join(", ") || "aucun"}.`,
      );
    }
    if (count >= MAX_CONSULTATIONS) {
      throw new Error(
        `Limite de ${MAX_CONSULTATIONS} consultations atteinte : conclus avec les informations obtenues.`,
      );
    }
    const text = question.trim();
    if (text.length === 0 || text.length > MAX_QUESTION_CHARS) {
      throw new Error(`La question doit faire de 1 à ${MAX_QUESTION_CHARS} caractères.`);
    }
    count += 1;

    // 1) La question est un message de la salle, signé par le directeur demandeur.
    const questionId = await runtime.recordMessage({
      conversationId: context.conversationId,
      sender: "agent",
      agentId: context.from.id,
      content: `→ ${target.displayName} : ${text}`,
      replyTo: context.replyTo,
      metadata: { kind: "consultation", to: target.slug },
    });
    await runtime.recordEvent({
      agentId: context.from.id,
      action: "agent.message_consultation",
      outcome: "success",
      entityType: "message",
      entityId: questionId,
      missionId: context.missionId,
      details: { to: target.slug, conversationId: context.conversationId },
    });
    context.emit({
      type: "consult",
      fromAgentId: context.from.id,
      toAgentId: target.id,
      status: "asked",
      detail: text,
    });

    // 2) Le directeur consulté répond avec son propre contexte, sans outils partagés ni historique.
    const peer: RoomPeer = {
      agentId: context.from.id,
      slug: context.from.slug,
      displayName: context.from.displayName,
      title: context.from.title,
      departmentName: context.from.departmentName,
    };
    const outcome = await invokeAgent(
      ports,
      {
        agentId: target.id,
        conversationId: context.conversationId,
        ...(context.missionId ? { missionId: context.missionId } : {}),
        room: {
          kind: "consult",
          peers: [peer],
          instruction: `${context.from.displayName} (${context.from.title}) te demande :\n${text}`,
          replyTo: questionId,
          messageKind: "consultation_reply",
        },
      },
      { ...options, ...(context.signal ? { signal: context.signal } : {}) },
    ).catch((error: unknown) => {
      throw new Error(
        `${target.displayName} n'a pas pu répondre (${
          error instanceof AppError ? error.userMessage : "erreur interne"
        }).`,
      );
    });

    const refused = REFUSAL.test(outcome.reply);
    context.emit({
      type: "consult",
      fromAgentId: context.from.id,
      toAgentId: target.id,
      status: refused ? "refused" : "answered",
      detail: outcome.reply,
    });
    return { agent: target.slug, answer: outcome.reply };
  };
}
