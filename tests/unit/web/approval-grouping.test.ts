import type { Approval } from "@primeo/shared";
import { describe, expect, it } from "vitest";
import {
  actionTypeLabel,
  compareApprovals,
  groupApprovals,
} from "../../../apps/web/src/components/approvals/grouping";

const make = (over: Partial<Approval>): Approval => ({
  id: crypto.randomUUID(),
  reference: "V-1",
  kind: "action",
  blockerKind: null,
  status: "pending",
  title: "t",
  summary: "s",
  question: null,
  options: [],
  agentId: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10",
  agentName: "Clara",
  missionId: null,
  missionReference: null,
  capability: "tasks.create",
  actionTool: "create_task",
  proposedAction: {},
  level: 2,
  urgency: "normal",
  recommendation: null,
  recommendedDecision: null,
  recommendationSource: "none",
  requiredApprovals: 1,
  designatedUserId: null,
  designatedUserName: null,
  votes: [],
  decisionComment: null,
  decidedAt: null,
  executedAt: null,
  executionSummary: null,
  executionError: null,
  createdAt: "2026-06-01T10:00:00.000Z",
  ...over,
});

describe("P62 — organisation des demandes", () => {
  const items = [
    make({
      reference: "V-1",
      urgency: "low",
      agentName: "Bruno",
      agentId: "b",
      createdAt: "2026-06-01T08:00:00Z",
    }),
    make({ reference: "V-2", urgency: "critical", createdAt: "2026-06-01T09:00:00Z" }),
    make({ reference: "V-3", urgency: "critical", createdAt: "2026-06-01T07:00:00Z" }),
    make({
      reference: "V-4",
      urgency: "high",
      kind: "escalation",
      blockerKind: "risk",
      actionTool: null,
    }),
  ];

  it("par urgence : de la plus critique à la plus faible, puis la plus ancienne d'abord", () => {
    const groups = groupApprovals(items, "urgency");
    expect(groups.map((g) => g.key)).toEqual(["critical", "high", "low"]);
    expect(groups[0]!.items.map((i) => i.reference)).toEqual(["V-3", "V-2"]);
  });

  it("par agent émetteur : le plus chargé d'abord", () => {
    const groups = groupApprovals(items, "agent");
    expect(groups[0]).toMatchObject({ label: "Clara" });
    expect(groups[0]!.items).toHaveLength(3);
    expect(groups[1]).toMatchObject({ label: "Bruno" });
  });

  it("par type d'action : blocages, outils et décisions distingués", () => {
    const labels = groupApprovals(items, "type").map((g) => g.label);
    expect(labels).toContain("Création de tâche");
    expect(labels).toContain("Blocage · Risque");
    expect(actionTypeLabel(make({ actionTool: null }))).toBe("Décision proposée");
    expect(actionTypeLabel(make({ actionTool: "outil_x" }))).toBe("Outil · outil_x");
  });

  it("l'ordre de traitement est stable et déterministe", () => {
    const sorted = [...items].sort(compareApprovals).map((i) => i.reference);
    expect(sorted).toEqual(["V-3", "V-2", "V-4", "V-1"]);
  });
});
