import { missionPriorityMeta, missionStatusMeta } from "@primeo/shared";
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
