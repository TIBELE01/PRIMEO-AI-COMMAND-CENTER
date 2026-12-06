import {
  APPROVAL_URGENCIES,
  APPROVAL_URGENCY_LABELS,
  BLOCKER_KIND_LABELS,
  type Approval,
  type ApprovalUrgency,
} from "@primeo/shared";

export type GroupBy = "urgency" | "agent" | "type";

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  urgency: "Par urgence",
  agent: "Par agent émetteur",
  type: "Par type d'action",
};

const TOOL_LABELS: Record<string, string> = {
  create_task: "Création de tâche",
  send_notification: "Notification au PDG",
  generate_report: "Publication de rapport",
  propose_decision: "Décision proposée",
};

/** Nature de la demande, lisible : blocage, outil proposé ou décision. */
export function actionTypeLabel(approval: Approval): string {
  if (approval.kind === "escalation") {
    const kind = BLOCKER_KIND_LABELS[approval.blockerKind as keyof typeof BLOCKER_KIND_LABELS];
    return kind ? `Blocage · ${kind}` : "Blocage";
  }
  if (approval.actionTool)
    return TOOL_LABELS[approval.actionTool] ?? `Outil · ${approval.actionTool}`;
  return "Décision proposée";
}

export const urgencyRank = (urgency: ApprovalUrgency): number =>
  APPROVAL_URGENCIES.indexOf(urgency);

/** Tri d'une file de traitement : le plus urgent d'abord, puis le plus ancien (premier arrivé, premier servi). */
export function compareApprovals(a: Approval, b: Approval): number {
  return (
    urgencyRank(a.urgency) - urgencyRank(b.urgency) ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.reference.localeCompare(b.reference)
  );
}

export interface ApprovalGroup {
  key: string;
  label: string;
  items: Approval[];
}

/**
 * Organise les demandes par urgence (de la plus critique à la plus faible), par agent émetteur
 * (le plus chargé d'abord) ou par type d'action. Dans chaque groupe : urgence puis ancienneté.
 */
export function groupApprovals(items: readonly Approval[], by: GroupBy): ApprovalGroup[] {
  const buckets = new Map<string, ApprovalGroup>();
  for (const item of items) {
    const [key, label] =
      by === "urgency"
        ? [item.urgency, `Urgence ${APPROVAL_URGENCY_LABELS[item.urgency].toLowerCase()}`]
        : by === "agent"
          ? [item.agentId, item.agentName]
          : [actionTypeLabel(item), actionTypeLabel(item)];
    const group = buckets.get(key) ?? { key, label, items: [] };
    group.items.push(item);
    buckets.set(key, group);
  }
  const groups = [...buckets.values()];
  for (const group of groups) group.items.sort(compareApprovals);
  if (by === "urgency") {
    groups.sort(
      (a, b) => urgencyRank(a.key as ApprovalUrgency) - urgencyRank(b.key as ApprovalUrgency),
    );
  } else {
    groups.sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label, "fr"));
  }
  return groups;
}
