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
  type IconName,
  ProgressBar,
} from "@primeo/ui";
import Link from "next/link";
import { MissionLevelBadge, MissionPriorityBadge, MissionStatusBadge } from "./badges";
import { formatDue, missionsHref, type DashboardParams } from "./format";
import { MissionFilters, type DirectorOption } from "./mission-filters";
import { MissionPager } from "./mission-pager";

type TileTone = "brand" | "accent" | "neutral" | "success" | "warning";

const tileTones: Record<TileTone, string> = {
  brand: "bg-brand-soft text-brand-ink",
  accent: "bg-accent-soft text-accent-ink",
  neutral: "bg-surface-muted text-muted",
  success: "bg-success-soft text-success-ink",
  warning: "bg-warning-soft text-warning-ink",
};

const tileBarTones: Record<TileTone, string> = {
  brand: "bg-brand",
  accent: "bg-accent",
  neutral: "bg-line-strong",
  success: "bg-success",
  warning: "bg-warning",
};

/** Tableau de bord des missions : synthèse par statut, recherche, filtres, cartes et pagination. */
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

  /** Les 5 indicateurs principaux demandés : Toutes, Ouvertes, Brouillon, Validées, Clôturées. */
  const primaryTiles: Array<{
    key: string;
    label: string;
    count: number;
    target: DashboardParams;
    icon: IconName;
    tone: TileTone;
  }> = [
    {
      key: "all",
      label: "Toutes",
      count: counts.total,
      target: {},
      icon: "missions",
      tone: "brand",
    },
    {
      key: "open",
      label: "Ouvertes",
      count: counts.total - closedCount(counts.byStatus),
      target: { scope: "open" },
      icon: "inbox",
      tone: "accent",
    },
    {
      key: "draft",
      label: "Brouillon",
      count: counts.byStatus.draft ?? 0,
      target: { status: "draft" },
      icon: "reports",
      tone: "neutral",
    },
    {
      key: "validated",
      label: "Validées",
      count: counts.byStatus.validated ?? 0,
      target: { status: "validated" },
      icon: "approvals",
      tone: "success",
    },
    {
      key: "completed",
      label: "Clôturées",
      count: counts.byStatus.completed ?? 0,
      target: { status: "completed" },
      icon: "check",
      tone: "success",
    },
  ];

  const secondaryTiles: Array<{
    key: string;
    label: string;
    count: number;
    target: DashboardParams;
    urgent?: boolean;
  }> = [
    ...MISSION_STATUSES.filter(
      (status) =>
        status !== "draft" &&
        status !== "validated" &&
        status !== "completed" &&
        (counts.byStatus[status] ?? 0) > 0,
    ).map((status) => ({
      key: status,
      label: missionStatusMeta(status).label,
      count: counts.byStatus[status] ?? 0,
      target: { status },
      urgent: status === "awaiting_approval" || status === "blocked",
    })),
    ...(counts.overdue > 0
      ? [
          {
            key: "overdue",
            label: "En retard",
            count: counts.overdue,
            target: { due: "overdue" },
            urgent: true,
          },
        ]
      : []),
  ];

  const hrefFor = (target: DashboardParams) =>
    missionsHref({
      ...target,
      priority: params.priority,
      agentId: params.agentId,
      q: params.q,
      sort: params.sort,
    });

  return (
    <div className="flex flex-col gap-5">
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

      <nav aria-label="Missions par statut" className="flex flex-col gap-2.5">
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {primaryTiles.map((tile, index) => {
            const active = isActive(tile.target);
            return (
              <li key={tile.key} className={cx(index === 0 && "col-span-2 sm:col-span-1")}>
                <Link
                  href={hrefFor(tile.target)}
                  aria-current={active ? "true" : undefined}
                  className={cx(
                    "group relative flex h-full items-center gap-3 overflow-hidden rounded-2xl border bg-surface p-3.5 shadow-card transition duration-200 sm:p-4",
                    active
                      ? "border-brand/50 ring-2 ring-brand/15"
                      : "border-line/70 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-card-hover",
                  )}
                >
                  <span
                    aria-hidden
                    className={cx(
                      "absolute inset-y-0 left-0 w-1",
                      active ? "bg-brand" : tileBarTones[tile.tone],
                    )}
                  />
                  <span
                    aria-hidden
                    className={cx(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                      tileTones[tile.tone],
                    )}
                  >
                    <Icon name={tile.icon} className="h-[18px] w-[18px]" />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="tabular text-xl leading-none font-semibold tracking-tight text-ink sm:text-2xl">
                      {tile.count}
                    </span>
                    <span className="mt-1 truncate text-[12px] font-medium text-muted">
                      {tile.label}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        {secondaryTiles.length > 0 ? (
          <ul className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
            {secondaryTiles.map((tile) => {
              const active = isActive(tile.target);
              return (
                <li key={tile.key} className="shrink-0">
                  <Link
                    href={hrefFor(tile.target)}
                    aria-current={active ? "true" : undefined}
                    className={cx(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition",
                      active
                        ? "border-brand bg-brand-soft text-brand-ink"
                        : tile.urgent
                          ? "border-warning/30 bg-warning-soft text-warning-ink hover:border-warning/60"
                          : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {tile.label}
                    <span className="tabular font-semibold">{tile.count}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}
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
        <section aria-label="Liste des missions" className="flex flex-col gap-3">
          <p className="text-xs font-medium text-subtle" aria-live="polite">
            {list.total} mission{list.total > 1 ? "s" : ""}
            {pageCount > 1 ? ` · page ${page} sur ${pageCount}` : ""}
          </p>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {list.items.map((mission) => (
              <MissionCard key={mission.id} mission={mission} timeZone={timeZone} now={now} />
            ))}
          </ul>
          <MissionPager current={params} page={page} pageCount={pageCount} />
        </section>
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
  const lead = mission.assignees.find((assignee) => assignee.role === "lead");
  return (
    <li className="h-full">
      <article
        className={cx(
          "group relative flex h-full flex-col gap-3 rounded-2xl border border-line/70 bg-surface p-4 shadow-card focus-within:ring-2 focus-within:ring-brand/35 sm:p-5",
          CARD_LIFT,
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="tabular text-[11px] font-semibold tracking-wide text-subtle">
              {mission.reference}
            </span>
            <h2 className="text-[15px] leading-snug font-semibold text-ink group-hover:text-brand-ink">
              <Link
                href={`/missions/${mission.id}`}
                className="after:absolute after:inset-0 focus-visible:outline-none"
              >
                {mission.title}
              </Link>
            </h2>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            <MissionPriorityBadge priority={mission.priority} />
            <MissionStatusBadge status={mission.status} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Icon name="directors" className="h-3.5 w-3.5 shrink-0 text-subtle" />
            <span className="truncate">{lead?.title ?? "Direction non assignée"}</span>
          </span>
          <span
            className={cx(
              "inline-flex items-center gap-1.5",
              overdue ? "font-semibold text-danger-ink" : "text-muted",
            )}
          >
            <Icon name="clock" className="h-3.5 w-3.5 shrink-0" />
            {mission.dueAt ? (
              <>
                {overdue ? "En retard · " : "Échéance "}
                {formatDue(mission.dueAt, timeZone)}
              </>
            ) : (
              "Sans échéance"
            )}
          </span>
          <MissionLevelBadge level={mission.level} />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {mission.assignees.length === 0 ? (
            <Badge tone="neutral">Aucun directeur assigné</Badge>
          ) : (
            mission.assignees.map((assignee) => (
              <span
                key={assignee.agentId}
                title={`${assignee.displayName} — ${MISSION_ROLE_LABELS[assignee.role]}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-muted py-0.5 pr-2.5 pl-0.5 text-xs text-ink"
              >
                <Avatar name={assignee.displayName} size="sm" className="h-6 w-6 text-[10px]" />
                <span className="truncate font-medium">{assignee.displayName}</span>
                <span className="text-subtle">
                  {assignee.role === "lead"
                    ? "· resp."
                    : `· ${MISSION_ROLE_LABELS[assignee.role].toLowerCase()}`}
                </span>
              </span>
            ))
          )}
        </div>

        <div className="mt-auto flex flex-col gap-2 pt-1">
          <ProgressBar
            label="Avancement"
            value={mission.progress}
            showValue
            tone={overdue ? "danger" : mission.progress >= 100 ? "success" : "brand"}
          />
          <span className="inline-flex items-center justify-end gap-1 text-xs font-semibold text-brand-ink opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
            Ouvrir la mission
            <Icon name="chevron-right" className="h-3.5 w-3.5" />
          </span>
        </div>
      </article>
    </li>
  );
}
