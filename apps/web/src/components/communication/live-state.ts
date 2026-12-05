import type { StreamEvent, ToolCallReport, TurnResult } from "@primeo/shared";

/** Prise de parole d'un directeur, telle qu'elle se construit pendant le flux. */
export interface LiveTurn {
  agentId: string;
  agentName: string;
  text: string;
  status: "running" | "done" | "skipped" | "error";
  tools: ToolCallReport[];
  round: number;
  result: TurnResult | null;
  error: string | null;
}

export interface LiveConsult {
  id: number;
  fromAgentId: string;
  toAgentId: string | null;
  status: "asked" | "answered" | "refused";
  detail: string;
}

/** État d'un tour en cours (conversation directe ou salle), reconstruit à partir des événements. */
export interface LiveState {
  conversationId: string | null;
  userMessageId: string | null;
  missionId: string | null;
  reference: string | null;
  agents: { id: string; name: string }[];
  /** Ordre d'apparition des directeurs (clés de `turns`). */
  order: string[];
  turns: Record<string, LiveTurn>;
  consults: LiveConsult[];
  title: string | null;
  deliverable: { reportId: string | null; title: string } | null;
  /** Erreur globale (hors directeur) : flux interrompu, droits, etc. */
  error: string | null;
  done: boolean;
}

export const initialLiveState = (): LiveState => ({
  conversationId: null,
  userMessageId: null,
  missionId: null,
  reference: null,
  agents: [],
  order: [],
  turns: {},
  consults: [],
  title: null,
  deliverable: null,
  error: null,
  done: false,
});

const blankTurn = (agentId: string, agentName: string): LiveTurn => ({
  agentId,
  agentName,
  text: "",
  status: "running",
  tools: [],
  round: 1,
  result: null,
  error: null,
});

/** Retourne l'état modifié sur un directeur (le crée au besoin, sans casser l'ordre). */
function withTurn(
  state: LiveState,
  agentId: string,
  change: (turn: LiveTurn) => LiveTurn,
): LiveState {
  const known = state.agents.find((agent) => agent.id === agentId);
  const current = state.turns[agentId] ?? blankTurn(agentId, known?.name ?? "Directeur");
  return {
    ...state,
    order: state.order.includes(agentId) ? state.order : [...state.order, agentId],
    turns: { ...state.turns, [agentId]: change(current) },
  };
}

export function reduceStream(state: LiveState, event: StreamEvent): LiveState {
  switch (event.type) {
    case "room":
      return {
        ...state,
        conversationId: event.conversationId,
        missionId: event.missionId,
        reference: event.reference,
        agents: event.agents,
      };
    case "start":
      return { ...state, conversationId: event.conversationId, userMessageId: event.userMessageId };
    case "turn_start":
      return withTurn(state, event.agentId, (turn) => ({
        ...blankTurn(event.agentId, event.agentName),
        // Un nouveau tour du même directeur remplace le précédent.
        agentName: event.agentName || turn.agentName,
      }));
    case "delta":
      return withTurn(state, event.agentId, (turn) => ({ ...turn, text: turn.text + event.text }));
    case "round":
      // Nouveau tour de modèle (après un outil) : le texte intermédiaire est remplacé par la suite.
      return withTurn(state, event.agentId, (turn) => ({
        ...turn,
        round: event.round,
        text: event.round > turn.round ? "" : turn.text,
      }));
    case "tool":
      return withTurn(state, event.agentId, (turn) => ({
        ...turn,
        tools: [...turn.tools, event.report],
      }));
    case "consult":
      return {
        ...state,
        consults: [
          ...state.consults,
          {
            id: state.consults.length,
            fromAgentId: event.fromAgentId,
            toAgentId: event.toAgentId,
            status: event.status,
            detail: event.detail,
          },
        ],
      };
    case "turn_end":
      return withTurn(state, event.agentId, (turn) => ({
        ...turn,
        // Le texte final fait foi (le flux peut avoir été tronqué par un changement de tour).
        text: event.result.skipped ? "" : event.result.reply || turn.text,
        status: event.result.skipped ? "skipped" : "done",
        result: event.result,
      }));
    case "title":
      return { ...state, title: event.title };
    case "deliverable":
      return { ...state, deliverable: { reportId: event.reportId, title: event.title } };
    case "error":
      return event.agentId
        ? withTurn(state, event.agentId, (turn) => ({
            ...turn,
            status: "error",
            error: event.message,
          }))
        : { ...state, error: event.message };
    case "done":
      return { ...state, done: true };
  }
}
