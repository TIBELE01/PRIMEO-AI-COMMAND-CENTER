"use client";

import {
  DELIVERABLE_KIND_LABELS,
  DELIVERABLE_STATUS_META,
  type MissionDeliverable,
} from "@primeo/shared";
import { Badge } from "@primeo/ui";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";

/** Un livrable remis : type, version, auteur, état, contenu repliable et décision du PDG. */
export function DeliverableView({
  deliverable,
  timeZone,
  defaultOpen = false,
}: {
  deliverable: MissionDeliverable;
  timeZone?: string | undefined;
  defaultOpen?: boolean;
}) {
  const status = DELIVERABLE_STATUS_META[deliverable.status];
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">{DELIVERABLE_KIND_LABELS[deliverable.kind]}</Badge>
        <span className="text-sm font-semibold">{deliverable.title}</span>
        <span className="text-xs text-muted">v{deliverable.version}</span>
        <Badge tone={status.tone} dot>
          {status.label}
        </Badge>
      </div>
      <p className="text-xs text-muted" title={formatFullDate(deliverable.createdAt, timeZone)}>
        Remis {formatRelativeTime(deliverable.createdAt)}
        {deliverable.authorName ? ` par ${deliverable.authorName}` : ""}
        {deliverable.submittedByName && !deliverable.authorName
          ? ` par ${deliverable.submittedByName}`
          : ""}
      </p>
      <details open={defaultOpen}>
        <summary className="cursor-pointer text-sm font-medium underline">Lire le livrable</summary>
        <div
          className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-surface-muted p-3 text-sm"
          data-testid="deliverable-content"
        >
          {deliverable.content}
        </div>
      </details>
      {deliverable.reviewedAt ? (
        <p className="text-xs text-muted" title={formatFullDate(deliverable.reviewedAt, timeZone)}>
          {deliverable.status === "approved" ? "Validé" : "Reprise demandée"}{" "}
          {formatRelativeTime(deliverable.reviewedAt)}
          {deliverable.reviewedByName ? ` par ${deliverable.reviewedByName}` : ""}
          {deliverable.reviewNote ? ` — « ${deliverable.reviewNote} »` : ""}
        </p>
      ) : null}
    </div>
  );
}
