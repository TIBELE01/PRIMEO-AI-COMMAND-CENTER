import { MISSION_LEVEL_LABELS, missionPriorityMeta, missionStatusMeta } from "@primeo/shared";
import { Badge } from "@primeo/ui";

/** Statut d'une mission : même libellé et même couleur partout dans l'application. */
export function MissionStatusBadge({ status }: { status: string }) {
  const meta = missionStatusMeta(status);
  return (
    <Badge tone={meta.tone} dot>
      {meta.label}
    </Badge>
  );
}

export function MissionPriorityBadge({ priority }: { priority: string }) {
  const meta = missionPriorityMeta(priority);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

/** Niveau hiérarchique : violet pour la direction (niveaux 1 et 2), bleu pour l'opérationnel (sous-agents). */
export function MissionLevelBadge({ level }: { level: number | null }) {
  if (level !== 1 && level !== 2 && level !== 3) return null;
  return <Badge tone={level === 3 ? "brand" : "violet"}>{MISSION_LEVEL_LABELS[level]}</Badge>;
}
