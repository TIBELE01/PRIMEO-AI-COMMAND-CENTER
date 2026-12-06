import {
  MISSION_LIFECYCLE_STEPS,
  MISSION_STATUSES,
  MISSION_TRANSITIONS,
  allowedMissionTransitions,
  isMissionOverdue,
  isTerminalMissionStatus,
  missionCreateSchema,
  missionPriorityRank,
  missionStatusMeta,
  missionStepIndex,
  missionTransitionRule,
  missionUpdateSchema,
} from "@primeo/shared";
import { describe, expect, it } from "vitest";

describe("cycle de vie des missions", () => {
  it("couvre le parcours création → assignation → exécution → soumission → validation → clôture", () => {
    expect(MISSION_LIFECYCLE_STEPS.map((step) => step.status)).toEqual([
      "draft",
      "pending",
      "in_progress",
      "awaiting_approval",
      "validated",
      "completed",
    ]);
    for (let i = 0; i < MISSION_LIFECYCLE_STEPS.length - 1; i += 1) {
      const from = MISSION_LIFECYCLE_STEPS[i]!.status;
      const to = MISSION_LIFECYCLE_STEPS[i + 1]!.status;
      expect(allowedMissionTransitions(from)).toContain(to);
    }
  });

  it("n'autorise aucune sortie depuis un statut terminal", () => {
    for (const status of MISSION_STATUSES.filter(isTerminalMissionStatus)) {
      expect(MISSION_TRANSITIONS[status]).toEqual([]);
    }
  });

  it("donne à chaque statut un libellé et une couleur, et tolère un statut inconnu", () => {
    for (const status of MISSION_STATUSES) expect(missionStatusMeta(status).label).not.toBe("");
    expect(missionStatusMeta("inconnu").tone).toBe("neutral");
  });

  it("place « bloquée » à l'étape d'exécution", () => {
    expect(missionStepIndex("blocked")).toBe(missionStepIndex("in_progress"));
    expect(missionStepIndex("failed")).toBe(-1);
  });

  it("exige une explication ou un livrable là où la base l'exige", () => {
    expect(missionTransitionRule("in_progress", "awaiting_approval").requires).toBe("summary");
    expect(missionTransitionRule("in_progress", "blocked").requires).toBe("note");
    expect(missionTransitionRule("awaiting_approval", "in_progress").requires).toBe("note");
    expect(missionTransitionRule("pending", "in_progress").requires).toBe("none");
  });

  it("détecte le retard seulement pour une mission ouverte", () => {
    const now = new Date("2026-06-10T12:00:00Z");
    const late = "2026-06-01T00:00:00Z";
    expect(isMissionOverdue({ status: "in_progress", dueAt: late }, now)).toBe(true);
    expect(isMissionOverdue({ status: "completed", dueAt: late }, now)).toBe(false);
    expect(isMissionOverdue({ status: "in_progress", dueAt: null }, now)).toBe(false);
  });

  it("classe les priorités", () => {
    expect(missionPriorityRank("critical")).toBeGreaterThan(missionPriorityRank("high"));
    expect(missionPriorityRank("high")).toBeGreaterThan(missionPriorityRank("low"));
  });
});

describe("schémas d'écriture", () => {
  it("refuse un titre vide et applique les valeurs par défaut", () => {
    expect(missionCreateSchema.safeParse({ title: "  " }).success).toBe(false);
    const parsed = missionCreateSchema.parse({ title: "Lancer l'offre" });
    expect(parsed.priority).toBe("normal");
    expect(parsed.assignments).toEqual([]);
  });

  it("limite l'avancement à 99 % et refuse une mise à jour vide", () => {
    expect(missionUpdateSchema.safeParse({ progress: 100 }).success).toBe(false);
    expect(missionUpdateSchema.safeParse({}).success).toBe(false);
    expect(missionUpdateSchema.safeParse({ progress: 40 }).success).toBe(true);
  });
});
