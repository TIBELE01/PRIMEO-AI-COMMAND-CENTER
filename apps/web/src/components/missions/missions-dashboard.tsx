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

type TileTone = "brand" | "accent" | "neutral" | "success" | "violet";

const tileIconTones: Record<TileTone, string> = {
  brand:
    "bg-gradient-to-br from-[#0055ff] to-[#4f8cff] text-white shadow-[0_12px_24px_-12px_rgb(0_85_255/0.7)]",
  accent:
    "bg-gradient-to-br from-[#ff6600] to-[#ff9a4d] text-white shadow-[0_12px_24px_-12px_rgb(255_102_0/0.65)]",
  neutral:
    "bg-gradient-to-br from-[#64748b] to-[#a3b1c6] text-white shadow-[0_12px_24px_-12px_rgb(100_116_139/0.55)]",
  success:
    "bg-gradient-to-br from-[#00a352] to-[#34d399] text-white shadow-[0_12px_24px_-12px_rgb(0_163_82/0.6)]",
  violet:
    "bg-gradient-to-br from-[#7c3aed] to-[#a78bfa] text-white shadow-[0_12px_24px_-12px_rgb(124_58_237/0.6)]",
};

const tileBarTones: Record<TileTone, string> = {
  brand: "bg-gradient-to-r from-[#0055ff] to-[#5b9bff]",
  accent: "bg-gradient-to-r from-[#ff6600] to-[#ff9a4d]",
  neutral: "bg-gradient-to-r from-[#64748b] to-[#a3b1c6]",
  success: "bg-gradient-to-r from-[#00a352] to-[#34d399]",
  violet: "bg-gradient-to-r from-[#7c3aed] to-[#a78bfa]",
};

const tileGlows: Record<TileTone, string> = {
  brand: "bg-brand/10",
  accent: "bg-accent/10",
  neutral: "bg-subtle/10",
  success: "bg-success/10",
  violet: "bg-violet/10",
};

/** Bandeau supérieur des cartes mission, coloré selon le statut. */
const STATUS_STRIPE: Record<string, string> = {
  draft: "bg-gradient-to-r from-[#94a3b8] to-[#cbd5e1]",
  pending: "bg-gradient-to-r from-[#ff8533] to-[#ffb37a]",
  in_progress: "bg-gradient-to-r from-[#0055ff] to-[#5b9bff]",
  awaiting_approval: "bg-gradient-to-r from-[#e07f1a] to-[#fbbf24]",
  validated: "bg-gradient-to-r from-[#00a352] to-[#34d399]",
  blocked: "bg-gradient-to-r from-[#d41313] to-[#fb7185]",
  completed: "bg-gradient-to-r from-[#00a352] to-[#34d399]",
  failed: "bg-gradient-to-r from-[#d41313] to-[#fb7185]",
  cancelled: "bg-gradient-to-r from-[#64748b] to-[#94a3b8]",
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
      tone: "violet",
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
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {primaryTiles.map((tile, index) => {
            const active = isActive(tile.target);
            const share =
              counts.total > 0 ? Math.min(100, Math.round((tile.count / counts.total) * 100)) : 0;
            return (
              <li key={tile.key} className={cx(index === 0 && "col-span-2 sm:col-span-1")}>
                <Link
                  href={hrefFor(tile.target)}
                  aria-current={active ? "true" : undefined}
                  className={cx(
                    "group relative flex h-full flex-col gap-3 overflow-hidden rounded-3xl border p-4 shadow-card transition duration-200",
                    active
                      ? "border-brand/40 bg-gradient-to-br from-brand-soft via-surface to-surface ring-2 ring-brand/15"
                      : "border-line/60 bg-surface hover:-translate-y-0.5 hover:border-brand/25 hover:shadow-card-hover",
                  )}
                >
                  <span
                    aria-hidden
                    className={cx(
                      "pointer-events-none absolute -top-10 -right-8 h-28 w-28 rounded-full blur-2xl",
                      tileGlows[tile.tone],
                    )}
                  />
                  <div className="relative flex items-start justify-between gap-2">
                    <span
                      aria-hidden
                      className={cx(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl [&>svg]:h-5 [&>svg]:w-5",
                        tileIconTones[tile.tone],
                      )}
                    >
                      <Icon name={tile.icon} />
                    </span>
                    <span
                      aria-hidden
                      className={cx(
                        "flex h-7 w-7 items-center justify-center rounded-full transition",
                        active
                          ? "bg-brand text-white"
                          : "bg-surface-muted text-subtle group-hover:bg-brand-soft group-hover:text-brand-ink",
                      )}
                    >
                      <Icon name="chevron-right" className="h-3.5 w-3.5" />
                    </span>
                  </div>
                  <div className="relative flex flex-1 flex-col justify-end">
                    <span className="tabular text-[30px] leading-none font-bold tracking-tight text-ink">
                      {tile.count}
                    </span>
                    <span className="mt-1.5 text-[11.5px] font-semibold tracking-[0.1em] text-muted uppercase">
                      {tile.label}
                    </span>
                  </div>
                  <span
                    aria-hidden
                    className="relative block h-1.5 overflow-hidden rounded-full bg-line/60"
                  >
                    <span
                      className={cx("block h-full rounded-full", tileBarTones[tile.tone])}
                      style={{ width: `${share}%` }}
                    />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        {secondaryTiles.length > 0 ? (
          <ul className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5">
            {secondaryTiles.map((tile) => {
              const active = isActive(tile.target);
              return (
                <li key={tile.key} className="shrink-0">
                  <Link
                    href={hrefFor(tile.target)}
                    aria-current={active ? "true" : undefined}
                    className={cx(
                      "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold shadow-xs transition",
                      active
                        ? "border-brand bg-brand text-white shadow-brand"
                        : tile.urgent
                          ? "border-warning/30 bg-warning-soft text-warning-ink hover:border-warning/60"
                          : "border-line/70 bg-surface text-muted hover:border-brand/30 hover:text-brand-ink",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        "h-1.5 w-1.5 rounded-full",
                        active ? "bg-white" : tile.urgent ? "bg-warning" : "bg-brand/70",
                      )}
                    />
                    {tile.label}
                    <span className="tabular font-bold">{tile.count}</span>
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
          <p
            className="text-xs font-semibold tracking-wide text-subtle uppercase"
            aria-live="polite"
          >
            {list.total} mission{list.total > 1 ? "s" : ""}
            {pageCount > 1 ? ` · page ${page} sur ${pageCount}` : ""}
          </p>
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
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
  const stripe = STATUS_STRIPE[mission.status] ?? STATUS_STRIPE.draft;
  return (
    <li className="h-full">
      <article
        className={cx(
          "group relative flex h-full flex-col gap-3.5 overflow-hidden rounded-3xl border border-line/60 bg-surface p-5 shadow-card focus-within:ring-2 focus-within:ring-brand/35 sm:p-5",
          CARD_LIFT,
        )}
      >
        <span aria-hidden className={cx("absolute inset-x-0 top-0 h-1.5", stripe)} />
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="tabular inline-flex w-fit items-center gap-1.5 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-bold tracking-wide text-subtle">
              {mission.reference}
            </span>
            <h2 className="text-[16px] leading-snug font-bold tracking-tight text-ink group-hover:text-brand-ink">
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

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1">
            <Icon name="directors" className="h-3.5 w-3.5 shrink-0 text-brand" />
            <span className="truncate font-medium">{lead?.title ?? "Direction non assignée"}</span>
          </span>
          <span
            className={cx(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1",
              overdue
                ? "bg-danger-soft font-semibold text-danger-ink"
                : "bg-surface-muted text-muted",
            )}
          >
            <Icon name="clock" className="h-3.5 w-3.5 shrink-0" />
            {mission.dueAt ? (
              <>
                {overdue ? "En retard · " : ""}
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
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line/60 bg-surface py-0.5 pr-2.5 pl-0.5 text-xs text-ink shadow-xs"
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

        <div className="mt-auto flex flex-col gap-3 pt-1">
          <ProgressBar
            label="Avancement"
            value={mission.progress}
            showValue
            tone={overdue ? "danger" : mission.progress >= 100 ? "success" : "brand"}
          />
          <span className="inline-flex items-center justify-end">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand-ink transition group-hover:bg-gradient-to-r group-hover:from-[#0055ff] group-hover:to-[#2f7bff] group-hover:text-white">
              Ouvrir la mission
              <Icon name="chevron-right" className="h-3.5 w-3.5" />
            </span>
          </span>
        </div>
      </article>
    </li>
  );
}
