import { routeRequest, type MissionView } from "@primeo/orchestration";
import type { AgentSummary } from "@primeo/shared";
import { describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const agent = (
  n: number,
  title: string,
  responsibilities: string[],
  status = "active",
): AgentSummary =>
  ({
    id: id(n),
    displayName: `Agent ${n}`,
    title,
    departmentName: null,
    responsibilities,
    personality: "",
    status,
  }) as unknown as AgentSummary;

const agents = [
  agent(1, "Directeur général", ["Piloter l'entreprise"]),
  agent(2, "Directeur financier", ["Suivre le budget et la trésorerie"]),
  agent(3, "Directeur marketing", ["Campagnes et contenu social"]),
  agent(4, "Directeur technique", ["Infrastructure"], "paused"),
];

const mission = (overrides: Partial<MissionView> = {}): MissionView => ({
  id: id(9),
  reference: "M-2026-000009",
  title: "Revue du budget",
  description: null,
  status: "in_progress",
  priority: "normal",
  dueAt: null,
  assignees: [
    { agentId: id(3), role: "contributor" },
    { agentId: id(2), role: "lead" },
  ],
  ...overrides,
});

describe("routage du moteur d'orchestration", () => {
  it("mission : le responsable mène, avec la raison", () => {
    const decision = routeRequest(
      { type: "mission", missionId: id(9) },
      { agents, mission: mission() },
    );
    expect(decision.agents).toHaveLength(1);
    expect(decision.agents[0]).toMatchObject({
      agentId: id(2),
      role: "lead",
      reason: "Responsable de la mission",
    });
    expect(decision.missionId).toBe(id(9));
    expect(decision.instruction).toContain("Revue du budget");
  });

  it("mission sans responsable actif : le directeur le plus pertinent d'après le contenu", () => {
    const decision = routeRequest(
      { type: "mission", missionId: id(9) },
      { agents, mission: mission({ assignees: [{ agentId: id(4), role: "lead" }] }) },
    );
    expect(decision.agents[0]?.agentId).toBe(id(2));
    expect(decision.agents[0]?.reason).toMatch(/Aucun responsable/);
  });

  it.each(["completed", "failed", "cancelled", "draft"])(
    "mission au statut %s : rien à faire",
    (status) => {
      const decision = routeRequest(
        { type: "mission", missionId: id(9) },
        { agents, mission: mission({ status }) },
      );
      expect(decision.agents).toEqual([]);
      expect(decision.skippedReason).toMatch(/rien à faire/);
    },
  );

  it("mission introuvable : demande ignorée avec explication", () => {
    const decision = routeRequest({ type: "mission", missionId: id(9) }, { agents, mission: null });
    expect(decision.agents).toEqual([]);
    expect(decision.skippedReason).toBe("Mission introuvable.");
  });

  it("message : choisit le directeur d'après le sujet", () => {
    const decision = routeRequest(
      { type: "message", message: "Prépare la campagne sur les réseaux sociaux" },
      { agents, mission: null },
    );
    expect(decision.agents[0]?.agentId).toBe(id(3));
  });

  it("message : sans correspondance, la direction générale", () => {
    const decision = routeRequest(
      { type: "message", message: "zzz qqq" },
      { agents, mission: null },
    );
    expect(decision.agents[0]?.agentId).toBe(id(1));
  });

  it("message : le directeur désigné est respecté, sauf s'il est inactif", () => {
    expect(
      routeRequest(
        { type: "message", message: "Bonjour", agentId: id(2) },
        { agents, mission: null },
      ).agents[0]?.agentId,
    ).toBe(id(2));
    expect(
      routeRequest(
        { type: "message", message: "Bonjour", agentId: id(4) },
        { agents, mission: null },
      ).skippedReason,
    ).toMatch(/pas actif/);
  });

  it("événement : le responsable de la mission, sinon la direction générale", () => {
    const withMission = routeRequest(
      { type: "event", event: "mission.blocked", missionId: id(9), detail: "Données manquantes" },
      { agents, mission: mission() },
    );
    expect(withMission.agents[0]?.agentId).toBe(id(2));
    expect(withMission.instruction).toContain("Données manquantes");
    const without = routeRequest(
      { type: "event", event: "indicator.alert" },
      { agents, mission: null },
    );
    expect(without.agents[0]?.agentId).toBe(id(1));
  });

  it("aucun directeur actif : demande ignorée, jamais d'erreur", () => {
    const decision = routeRequest(
      { type: "message", message: "Bonjour" },
      { agents: [agents[3]!], mission: null },
    );
    expect(decision.agents).toEqual([]);
  });
});
