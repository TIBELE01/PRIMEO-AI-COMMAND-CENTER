import {
  ANALYTICS_BUCKETS,
  ANALYTICS_RANGES,
  ANALYTICS_RANGE_LABELS,
  MISSION_STATUSES,
  formatHours,
  missionStatusMeta,
  type AnalyticsBucket,
  type MissionAnalytics,
} from "@primeo/shared";
import { Card, CardBody, CardHeader, EmptyState, StatCard, cx } from "@primeo/ui";
import Link from "next/link";
import { MissionStatusBadge } from "./badges";
import { formatDue } from "./format";

const BUCKET_LABELS: Record<AnalyticsBucket, string> = {
  day: "Par jour",
  week: "Par semaine",
  month: "Par mois",
};

const TONE_BAR: Record<string, string> = {
  neutral: "bg-subtle",
  accent: "bg-accent",
  brand: "bg-brand",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

/** Les indicateurs clés des missions : réutilisés par l'analytique et par le Executive Dashboard. */
export function MissionKpis({ analytics }: { analytics: MissionAnalytics }) {
  const rate = analytics.onTimeRate;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        label="Missions"
        value={analytics.total}
        hint={`${analytics.completed} clôturée${analytics.completed > 1 ? "s" : ""} sur la période`}
      />
      <StatCard
        label="Respect des échéances"
        value={rate === null ? "—" : `${String(rate).replace(".", ",")} %`}
        hint={
          analytics.dueTracked === 0
            ? "Aucune mission clôturée avec échéance"
            : `${analytics.onTime} sur ${analytics.dueTracked} clôturées dans les temps`
        }
      />
      <StatCard
        label="Durée moyenne de traitement"
        value={formatHours(analytics.avgProcessingHours)}
        hint="Du démarrage à la clôture"
      />
      <StatCard
        label="En retard / bloquées"
        value={`${analytics.late} / ${analytics.blocked}`}
        hint="Missions ouvertes dépassant leur échéance / bloquées"
      />
    </div>
  );
}

function Bar({ value, max, className }: { value: number; max: number; className?: string }) {
  const width = max > 0 ? Math.max(value > 0 ? 3 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted" aria-hidden>
      <div
        className={cx("h-full rounded-full", className ?? "bg-brand")}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

const periodLabel = (iso: string, bucket: AnalyticsBucket, timeZone?: string) =>
  new Intl.DateTimeFormat("fr-FR", {
    ...(bucket === "month"
      ? { month: "short", year: "2-digit" }
      : { day: "2-digit", month: "short" }),
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(iso));

function MissionLinks({
  items,
  timeZone,
  empty,
}: {
  items: MissionAnalytics["lateMissions"];
  timeZone?: string | undefined;
  empty: string;
}) {
  if (items.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {items.map((mission) => (
        <li key={mission.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-mono text-xs text-muted">{mission.reference}</span>
          <Link href={`/missions/${mission.id}`} className="font-medium underline">
            {mission.title}
          </Link>
          <MissionStatusBadge status={mission.status} />
          {mission.dueAt ? (
            <span className="text-xs text-muted">
              échéance {formatDue(mission.dueAt, timeZone)}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Tableau de bord analytique des missions (statuts, directeurs, périodes, échéances, délais). */
export function AnalyticsDashboard({
  analytics,
  days,
  timeZone,
}: {
  analytics: MissionAnalytics;
  days: number;
  timeZone?: string | undefined;
}) {
  const href = (next: { days?: number; bucket?: AnalyticsBucket }) =>
    `/missions/analytics?days=${next.days ?? days}&bucket=${next.bucket ?? analytics.bucket}`;
  const maxStatus = Math.max(1, ...MISSION_STATUSES.map((s) => analytics.byStatus[s] ?? 0));
  const maxPeriod = Math.max(1, ...analytics.byPeriod.map((p) => Math.max(p.created, p.completed)));
  const maxDirector = Math.max(1, ...analytics.byDirector.map((d) => d.total));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div role="group" aria-label="Période analysée" className="flex flex-wrap gap-2">
          {ANALYTICS_RANGES.map((range) => (
            <Link
              key={range}
              href={href({ days: Number(range) })}
              aria-current={Number(range) === days ? "true" : undefined}
              className={cx(
                "rounded-full border px-3 py-1 text-sm transition",
                Number(range) === days
                  ? "border-brand bg-brand-soft font-medium text-brand-ink"
                  : "border-line text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {ANALYTICS_RANGE_LABELS[range]}
            </Link>
          ))}
        </div>
        <div role="group" aria-label="Regroupement" className="flex flex-wrap gap-2">
          {ANALYTICS_BUCKETS.map((bucket) => (
            <Link
              key={bucket}
              href={href({ bucket })}
              aria-current={bucket === analytics.bucket ? "true" : undefined}
              className={cx(
                "rounded-full border px-3 py-1 text-sm transition",
                bucket === analytics.bucket
                  ? "border-brand bg-brand-soft font-medium text-brand-ink"
                  : "border-line text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {BUCKET_LABELS[bucket]}
            </Link>
          ))}
        </div>
      </div>

      <MissionKpis analytics={analytics} />

      {analytics.total === 0 ? (
        <Card>
          <EmptyState
            icon="missions"
            title="Aucune mission sur cette période"
            description="Élargissez la période ou créez votre première mission."
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Missions par statut"
                description="Missions créées sur la période."
              />
              <CardBody>
                <ul className="flex flex-col gap-2">
                  {MISSION_STATUSES.map((status) => {
                    const count = analytics.byStatus[status] ?? 0;
                    return (
                      <li key={status} className="flex items-center gap-3 text-sm">
                        <span className="w-28 shrink-0">{missionStatusMeta(status).label}</span>
                        <Bar
                          value={count}
                          max={maxStatus}
                          className={TONE_BAR[missionStatusMeta(status).tone] ?? "bg-brand"}
                        />
                        <span className="tabular w-8 text-right font-medium">{count}</span>
                      </li>
                    );
                  })}
                </ul>
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Missions par période"
                description="Créées (bleu) et clôturées (vert)."
              />
              <CardBody>
                <ul className="flex flex-col gap-2">
                  {analytics.byPeriod.map((point) => (
                    <li key={point.start} className="flex items-center gap-3 text-sm">
                      <span className="w-16 shrink-0 text-muted">
                        {periodLabel(point.start, analytics.bucket, timeZone)}
                      </span>
                      <div className="flex flex-1 flex-col gap-1">
                        <Bar value={point.created} max={maxPeriod} className="bg-brand" />
                        <Bar value={point.completed} max={maxPeriod} className="bg-success" />
                      </div>
                      <span className="tabular w-14 text-right text-xs">
                        {point.created} / {point.completed}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Missions par directeur"
              description="Une mission compte pour chacun de ses directeurs assignés."
            />
            <CardBody>
              {analytics.byDirector.length === 0 ? (
                <p className="text-sm text-muted">Aucune mission assignée sur la période.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[34rem] text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs text-muted">
                        <th className="py-2 pr-3 font-medium">Directeur</th>
                        <th className="py-2 pr-3 font-medium">Missions</th>
                        <th className="py-2 pr-3 text-right font-medium">Clôturées</th>
                        <th className="py-2 pr-3 text-right font-medium">En retard</th>
                        <th className="py-2 pr-3 text-right font-medium">Bloquées</th>
                        <th className="py-2 text-right font-medium">Durée moy.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.byDirector.map((director) => (
                        <tr key={director.agentId} className="border-b border-line last:border-0">
                          <td className="py-2 pr-3">
                            <Link
                              href={`/directors/${director.agentId}`}
                              className="font-medium underline"
                            >
                              {director.name}
                            </Link>
                            <span className="block text-xs text-muted">{director.title}</span>
                          </td>
                          <td className="py-2 pr-3">
                            <div className="flex items-center gap-2">
                              <Bar value={director.total} max={maxDirector} />
                              <span className="tabular w-6 text-right font-medium">
                                {director.total}
                              </span>
                            </div>
                          </td>
                          <td className="tabular py-2 pr-3 text-right">{director.completed}</td>
                          <td className="tabular py-2 pr-3 text-right">{director.late}</td>
                          <td className="tabular py-2 pr-3 text-right">{director.blocked}</td>
                          <td className="tabular py-2 text-right">
                            {formatHours(director.avgProcessingHours)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Missions en retard"
                description="Échéance dépassée, mission non terminée."
              />
              <CardBody>
                <MissionLinks
                  items={analytics.lateMissions}
                  timeZone={timeZone}
                  empty="Aucune mission en retard."
                />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Missions bloquées" description="Un obstacle empêche d'avancer." />
              <CardBody>
                <MissionLinks
                  items={analytics.blockedMissions}
                  timeZone={timeZone}
                  empty="Aucune mission bloquée."
                />
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
