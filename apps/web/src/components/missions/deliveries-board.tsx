"use client";

import {
  DELIVERY_FILTERS,
  DELIVERY_FILTER_LABELS,
  type DeliveryFilter,
  type DeliveryList,
  type MissionDeliverableReview,
} from "@primeo/shared";
import { Card, CardBody, EmptyState, cx } from "@primeo/ui";
import Link from "next/link";
import type { ActionResult } from "@/services/api/action-result";
import { DeliverableView } from "./deliverable-card";
import { ReviewControls } from "./deliverable-forms";
import { MissionPriorityBadge, MissionStatusBadge } from "./badges";
import { formatDue } from "./format";

export type ReviewAction = (
  deliverableId: string,
  missionId: string,
  input: MissionDeliverableReview,
) => Promise<ActionResult<null>>;

/** Espace de validation : les livrables remis par les directeurs, à valider ou à renvoyer en reprise. */
export function DeliveriesBoard({
  list,
  filter,
  canManage,
  timeZone,
  review,
}: {
  list: DeliveryList;
  filter: DeliveryFilter;
  canManage: boolean;
  timeZone?: string | undefined;
  review: ReviewAction;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Filtrer les livrables" className="flex flex-wrap gap-2">
        {DELIVERY_FILTERS.map((value) => (
          <Link
            key={value}
            role="tab"
            aria-selected={value === filter}
            href={
              value === "pending" ? "/missions/validation" : `/missions/validation?filter=${value}`
            }
            className={cx(
              "rounded-full border px-3 py-1 text-sm transition",
              value === filter
                ? "border-brand bg-brand-soft font-medium text-brand-ink"
                : "border-line text-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {DELIVERY_FILTER_LABELS[value]}
            {value === "pending" ? ` (${list.pendingCount})` : ""}
          </Link>
        ))}
      </div>

      {list.items.length === 0 ? (
        <Card>
          <EmptyState
            icon="approvals"
            title={
              filter === "pending" ? "Aucun livrable à examiner" : "Aucun livrable pour ce filtre"
            }
            description={
              filter === "pending"
                ? "Quand un directeur remet un livrable, il apparaît ici pour validation."
                : "Les livrables remis sur les missions apparaîtront ici."
            }
          />
        </Card>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.items.map(({ deliverable, mission }) => {
            const decidable =
              canManage &&
              deliverable.status === "submitted" &&
              mission.status === "awaiting_approval";
            return (
              <li key={deliverable.id}>
                <Card>
                  <CardBody>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted">{mission.reference}</span>
                      <Link
                        href={`/missions/${mission.id}`}
                        className="text-sm font-semibold underline"
                      >
                        {mission.title}
                      </Link>
                      <MissionStatusBadge status={mission.status} />
                      <MissionPriorityBadge priority={mission.priority} />
                    </div>
                    <p className="text-xs text-muted">
                      {mission.leadName ? `Responsable : ${mission.leadName}` : "Sans responsable"}
                      {mission.dueAt ? ` · Échéance : ${formatDue(mission.dueAt, timeZone)}` : ""}
                    </p>
                    <DeliverableView
                      deliverable={deliverable}
                      timeZone={timeZone}
                      defaultOpen={deliverable.status === "submitted"}
                    />
                    {decidable ? (
                      <ReviewControls
                        review={(input) => review(deliverable.id, mission.id, input)}
                      />
                    ) : null}
                  </CardBody>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
