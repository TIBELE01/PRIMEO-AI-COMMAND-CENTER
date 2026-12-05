import type { Agent, Participant } from "@primeo/shared";

type AgentLike = Pick<
  Agent,
  "id" | "slug" | "displayName" | "title" | "departmentName" | "status" | "kind"
>;

export const toParticipant = (agent: AgentLike): Participant => ({
  agentId: agent.id,
  slug: agent.slug,
  displayName: agent.displayName,
  title: agent.title,
  departmentName: agent.departmentName,
  active: agent.status === "active",
});

/** Directeurs actifs, dans l'ordre d'affichage de la liste. */
export const activeDirectors = (agents: AgentLike[]): Participant[] =>
  agents
    .filter((agent) => agent.kind === "director" && agent.status === "active")
    .map(toParticipant);
