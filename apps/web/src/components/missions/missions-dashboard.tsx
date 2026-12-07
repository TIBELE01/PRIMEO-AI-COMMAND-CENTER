import {
  isMissionOverdue,
  MISSION_PAGE_SIZE,
  MISSION_ROLE_LABELS,
  MISSION_STATUSES,
  missionStatusMeta,
  type MissionList,
  type MissionSummary,
} from "@primeo/shared";
import {
  Alert,
  Avatar,
  Badge,
  CARD_LIFT,
  Card,
  cx,
  EmptyState,
  Icon,
  ProgressBar,
} from "@primeo/ui";
import Link from "next/link";
import { MissionLevelBadge, MissionPriorityBadge, MissionStatusBadge } from "./badges";
import { formatDue, missionsHref, type DashboardParams } from "./format";
import { MissionFilters, type DirectorOption } from "./mission-filters";
import { MissionPager } from "./mission-pager";

/** Tableau de bord des missions : synthèse par statut, filtres, liste cliquable et pagination. */
export function MissionsDashboard({
  list,
  params,
  directors,
  timeZone,
  now = new Date(),
}: {
  list: MissionList;
  params: DashboardParams;
  directors: DirectorOption[];
  timeZone?: string | undefined;
  now?: Date;
}) {
  const { counts } = list;
  const toValidate = counts.byStatus.awaiting_approval ?? 0;
  const blocked = counts.byStatus.blocked ?? 0;
  const page = Math.floor((params.page ?? 1) - 1) + 1;
  const pageCount = Math.max(1, Math.ceil(list.total / MISSION_PAGE_SIZE));
  const isActive = (candidate: DashboardParams) =>
    (candidate.status ?? "") === (params.status ?? "") &&
    (candidate.scope ?? "") === (params.scope ?? "") &&
    (candidate.due ?? "") === (params.due ?? "");

  const chips: Array<{ label: string; count: number; target: DashboardParams; urgent?: boolean }> =
    [
      { label: "Toutes", count: counts.total, target: {} },
      {
        label: "Ouvertes",
        count: counts.total - closedCount(counts.byStatus),
        target: { scope: "open" },
      },
      ...MISSION_STATUSES.filter((status) => (counts.byStatus[status] ?? 0) > 0).map((status) => ({
        label: missionStatusMeta(status).label,
        count: counts.byStatus[status] ?? 0,
        target: { status },
        urgent: status === "awaiting_approval" || status === "blocked",
      })),
      ...(counts.overdue > 0
        ? [{ label: "En retard", count: counts.overdue, target: { due: "overdue" }, urgent: true }]
        : []),
    ];

  return (
    <div className="flex flex-col gap-8">
      {toValidate > 0 || blocked > 0 || counts.overdue > 0 ? (
        <Alert tone="warning" title="À traiter">
          {[
            toValidate > 0 &&
              `${toValidate} mission${toValidate > 1 ? "s" : ""} en attente de votre validation`,
            blocked > 0 && `${blocked} bloquée${blocked > 1 ? "s" : ""}`,
            counts.overdue > 0 && `${counts.overdue} en retard`,
          ]
            .filter(Boolean)
            .join(" · ")}
          .
        </Alert>
      ) : null}

      <nav aria-label="Missions par statut" className="flex flex-wrap gap-2">
        {chips.map((chip) => {
          const active = isActive(chip.target);
          return (
            <Link
              key={chip.label}
              href={missionsHref({
                ...chip.target,
                priority: params.priority,
                agentId: params.agentId,
                q: params.q,
                sort: params.sort,
              })}
              aria-current={active ? "true" : undefined}
              className={cx(
                "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
                active
                  ? "border-brand bg-brand-soft text-brand-ink"
                  : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {chip.label}
              <span
                className={cx(
                  "tabular rounded-full px-1.5 text-xs font-semibold",
                  chip.urgent && !active ? "bg-warning-soft text-warning-ink" : "bg-surface-muted",
                )}
              >
                {chip.count}
              </span>
            </Link>
          );
        })}
      </nav>

      <MissionFilters current={params} directors={directors} />

      {list.items.length === 0 ? (
        <Card>
          <EmptyState
            icon="missions"
            title={
              counts.total === 0 ? "Aucune mission pour l'instant" : "Aucune mission ne correspond"
            }
            description={
              counts.total === 0
                ? "Créez votre première mission et confiez-la à un ou plusieurs directeurs."
                : "Modifiez ou réinitialisez les filtres pour élargir la recherche."
            }
          />
        </Card>
      ) : (
        <>
          <p className="text-sm text-muted" aria-live="polite">
            {list.total} mission{list.total > 1 ? "s" : ""}
            {pageCount > 1 ? ` · page ${page} sur ${pageCount}` : ""}
          </p>
          <ul className="flex flex-col gap-4">
            {list.items.map((mission) => (
              <MissionCard key={mission.id} mission={mission} timeZone={timeZone} now={now} />
            ))}
          </ul>
          <MissionPager current={params} page={page} pageCount={pageCount} />
        </>
      )}
    </div>
  );
}

function closedCount(byStatus: Record<string, number>): number {
  return (byStatus.completed ?? 0) + (byStatus.failed ?? 0) + (byStatus.cancelled ?? 0);
}

function MissionCard({
  mission,
  timeZone,
  now,
}: {
  mission: MissionSummary;
  timeZone?: string | undefined;
  now: Date;
}) {
  const overdue = isMissionOverdue(mission, now);
  return (
    <li>
      <Link
        href={`/missions/${mission.id}`}
        className={cx(
          "group block rounded-xl border border-line/80 bg-surface p-5 shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:p-6",
          CARD_LIFT,
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="tabular text-xs font-medium text-subtle">{mission.reference}</p>
            <h2 className="mt-0.5 text-base font-semibold text-ink group-hover:text-brand-ink">
              {mission.title}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <MissionLevelBadge level={mission.level} />
            <MissionPriorityBadge priority={mission.priority} />
            <MissionStatusBadge status={mission.status} />
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <ProgressBar label="Avancement" value={mission.progress} showValue />
          <p
            className={cx(
              "flex items-center gap-1.5 text-sm",
              overdue ? "font-semibold text-danger-ink" : "text-muted",
            )}
          >
            <Icon name="clock" className="h-4 w-4" />
            {mission.dueAt ? (
              <>
                {overdue ? "En retard · " : "Échéance "}
                {formatDue(mission.dueAt, timeZone)}
              </>
            ) : (
              "Sans échéance"
            )}
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {mission.assignees.length === 0 ? (
            <Badge tone="neutral">Aucun directeur assigné</Badge>
          ) : (
            mission.assignees.map((assignee) => (
              <span
                key={assignee.agentId}
                title={`${assignee.displayName} — ${MISSION_ROLE_LABELS[assignee.role]}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted py-0.5 pr-2.5 pl-0.5 text-xs text-ink"
              >
                <Avatar name={assignee.displayName} />
                {assignee.displayName}
                {assignee.role === "lead" ? <span className="text-subtle">· resp.</span> : null}
              </span>
            ))
          )}
        </div>
      </Link>
    </li>
  );
}
