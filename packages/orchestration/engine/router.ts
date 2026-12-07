import { isTerminalMissionStatus, type AgentSummary } from "@primeo/shared";
import { suggestAgentsForMission } from "@primeo/agent-system";
import type {
  MissionView,
  OrchestrationRequest,
  RoutedAgent,
  RoutingContext,
  RoutingDecision,
} from "./types";

const EVENT_LABELS: Record<string, string> = {
  "mission.blocked": "Une mission est bloquée",
  "mission.overdue": "Une mission est en retard",
  "deliverable.submitted": "Un livrable vient d'être remis",
  "indicator.alert": "Un indicateur a franchi son seuil",
  "agent.failure": "Un traitement d'agent a échoué",
};

const EVENT_INSTRUCTIONS: Record<string, string> = {
  "mission.blocked":
    "Analyse la cause du blocage de cette mission, propose une solution concrète et, si besoin, demande l'arbitrage du PDG.",
  "mission.overdue":
    "Cette mission a dépassé son échéance. Fais le point sur l'avancement, identifie ce qui retarde et propose un nouveau plan.",
  "deliverable.submitted":
    "Un livrable a été remis. Relis-le, vérifie qu'il répond à l'objectif de la mission et résume ce qui reste à valider.",
  "indicator.alert":
    "Un indicateur de pilotage a franchi son seuil. Explique l'écart, ses causes probables et les actions à engager.",
  "agent.failure":
    "Un traitement d'agent a échoué. Évalue l'impact sur les missions en cours et propose la suite à donner.",
};

const nameOf = (agents: readonly AgentSummary[], id: string): string =>
  agents.find((agent) => agent.id === id)?.displayName ?? "Agent";

const isActive = (agents: readonly AgentSummary[], id: string): boolean =>
  agents.some((agent) => agent.id === id && agent.status === "active");

/** Direction générale : destinataire par défaut des événements sans mission (fonction « Directeur général… »). */
export function findGeneralDirector(agents: readonly AgentSummary[]): AgentSummary | undefined {
  const active = agents.filter((agent) => agent.status === "active");
  return (
    active.find((agent) =>
      /directeur\s+g[ée]n[ée]ral|directrice\s+g[ée]n[ée]rale|\bDG\b/i.test(agent.title),
    ) ?? active.find((agent) => /g[ée]n[ée]ral/i.test(agent.title))
  );
}

/** Équipe d'une mission : le responsable mène, les contributeurs et relecteurs sont ajoutés si actifs. */
function missionTeam(
  context: RoutingContext,
  mission: NonNullable<RoutingContext["mission"]>,
): RoutedAgent[] {
  const team = mission.assignees
    .filter((assignee) => isActive(context.agents, assignee.agentId))
    .sort(
      (a, b) =>
        ["lead", "contributor", "reviewer"].indexOf(a.role) -
        ["lead", "contributor", "reviewer"].indexOf(b.role),
    );
  return team.map((assignee) => ({
    agentId: assignee.agentId,
    displayName: nameOf(context.agents, assignee.agentId),
    role: assignee.role,
    reason:
      assignee.role === "lead"
        ? "Responsable de la mission"
        : assignee.role === "reviewer"
          ? "Relecteur de la mission"
          : "Contributeur de la mission",
  }));
}

/**
 * Décide qui intervient. Règles simples, déterministes et expliquées (aucun appel à un modèle) :
 * - mission : le responsable, sinon le directeur le plus pertinent d'après le contenu ;
 * - message : le directeur visé, sinon le plus pertinent d'après le texte, sinon la direction générale ;
 * - événement : le responsable de la mission concernée, sinon la direction générale.
 */
export function routeRequest(
  request: OrchestrationRequest,
  context: RoutingContext,
): RoutingDecision {
  const none = (
    instruction: string,
    skippedReason: string,
    missionId: string | null,
  ): RoutingDecision => ({
    agents: [],
    instruction,
    missionId,
    skippedReason,
  });

  if (request.type === "mission") {
    const mission = context.mission;
    if (!mission) return none("", "Mission introuvable.", request.missionId);
    if (isTerminalMissionStatus(mission.status) || mission.status === "draft") {
      return none(
        "",
        `Mission « ${mission.reference} » au statut « ${mission.status} » : rien à faire.`,
        mission.id,
      );
    }
    const instruction = request.instruction ?? defaultMissionInstruction(mission);
    let team = missionTeam(context, mission);
    if (team.length === 0) {
      const suggestion = suggestAgentsForMission(
        { title: mission.title, description: mission.description ?? undefined },
        context.agents,
      )[0];
      const fallback = suggestion
        ? context.agents.find((agent) => agent.id === suggestion.agentId)
        : findGeneralDirector(context.agents);
      if (!fallback)
        return none(
          instruction,
          "Aucun directeur actif disponible pour cette mission.",
          mission.id,
        );
      team = [
        {
          agentId: fallback.id,
          displayName: fallback.displayName,
          role: "lead",
          reason: suggestion
            ? `Aucun responsable désigné : le plus pertinent (${suggestion.reasons.join("; ") || "profil proche"})`
            : "Aucun responsable désigné : direction générale",
        },
      ];
    }
    // Un seul agent à la fois mène le travail ; la collaboration passe par l'outil consult_agent.
    const lead = team.find((agent) => agent.role === "lead") ?? team[0]!;
    return { agents: [lead], instruction, missionId: mission.id };
  }

  if (request.type === "message") {
    const mission = context.mission;
    if (request.agentId) {
      if (!isActive(context.agents, request.agentId)) {
        return none(
          request.message,
          "Le directeur visé n'est pas actif.",
          request.missionId ?? null,
        );
      }
      return {
        agents: [
          {
            agentId: request.agentId,
            displayName: nameOf(context.agents, request.agentId),
            role: "lead",
            reason: "Directeur désigné dans la demande",
          },
        ],
        instruction: request.message,
        missionId: request.missionId ?? null,
      };
    }
    const suggestion = suggestAgentsForMission(
      { title: request.message.slice(0, 200) },
      context.agents,
    )[0];
    const chosen = suggestion
      ? context.agents.find((agent) => agent.id === suggestion.agentId)
      : ((mission && missionTeam(context, mission)[0]
          ? context.agents.find((agent) => agent.id === missionTeam(context, mission)[0]!.agentId)
          : undefined) ?? findGeneralDirector(context.agents));
    if (!chosen)
      return none(request.message, "Aucun directeur actif disponible.", request.missionId ?? null);
    return {
      agents: [
        {
          agentId: chosen.id,
          displayName: chosen.displayName,
          role: "lead",
          reason: suggestion
            ? `Le plus pertinent pour ce message (${suggestion.reasons.join("; ") || "profil proche"})`
            : "Aucun directeur ne correspond précisément : direction générale",
        },
      ],
      instruction: request.message,
      missionId: request.missionId ?? null,
    };
  }

  // Événement
  const label = EVENT_LABELS[request.event] ?? request.event;
  const base = EVENT_INSTRUCTIONS[request.event] ?? "Analyse cet événement et propose la suite.";
  const instruction = `${label}${request.detail ? ` — ${request.detail}` : ""}. ${base}`;
  const mission = context.mission;
  if (mission) {
    const lead =
      missionTeam(context, mission).find((agent) => agent.role === "lead") ??
      missionTeam(context, mission)[0];
    if (lead) return { agents: [lead], instruction, missionId: mission.id };
  }
  const dg = findGeneralDirector(context.agents);
  if (!dg) return none(instruction, "Aucun directeur actif disponible.", request.missionId ?? null);
  return {
    agents: [
      {
        agentId: dg.id,
        displayName: dg.displayName,
        role: "lead",
        reason: "Événement transverse : direction générale",
      },
    ],
    instruction,
    missionId: mission?.id ?? null,
  };
}

/** Consigne par défaut d'une mission selon son niveau hiérarchique (les missions libres gardent la consigne générale). */
export function defaultMissionInstruction(mission: MissionView): string {
  const base = `Fais avancer la mission « ${mission.title} » selon ton rôle : indique où elle en est, ce que tu fais maintenant et ce qui reste à faire.`;
  if (mission.level === 1)
    return `${base} Mission stratégique : découpe-la en sous-missions pour les directeurs de département (list_subordinates, delegate_mission), puis consolide leurs résultats.`;
  if (mission.level === 2)
    return `${base} Découpe-la en tâches précises pour tes propres sous-agents (list_subordinates, delegate_mission), valide leurs résultats (review_mission_result) puis remets ton résultat consolidé.`;
  if (mission.level === 3)
    return `${base} Exécute la tâche toi-même puis remets ton résultat avec submit_mission_result.`;
  return base;
}
