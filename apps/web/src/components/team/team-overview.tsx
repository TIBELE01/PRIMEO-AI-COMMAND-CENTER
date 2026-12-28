import { OPENCODE_ROLE_LABELS, type OpenCodeOverview } from "@primeo/shared";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  buttonClasses,
  cx,
  Icon,
  type IconName,
} from "@primeo/ui";
import Link from "next/link";

const frDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "—";

type MetricTone = "neutral" | "brand" | "accent" | "warning" | "success" | "violet";

const metricTones: Record<MetricTone, { tile: string; wash: string }> = {
  neutral: {
    tile: "bg-surface-muted text-[#1b3b4f]",
    wash: "bg-surface-muted/60",
  },
  brand: {
    tile: "bg-brand-soft text-brand-ink",
    wash: "bg-surface-muted/45",
  },
  accent: {
    tile: "bg-accent-soft text-accent-ink",
    wash: "bg-surface-muted/45",
  },
  warning: {
    tile: "bg-warning-soft text-warning-ink",
    wash: "bg-surface-muted/45",
  },
  success: {
    tile: "bg-success-soft text-success-ink",
    wash: "bg-surface-muted/45",
  },
  violet: {
    tile: "bg-violet-soft text-violet-ink",
    wash: "bg-surface-muted/45",
  },
};

/** Tuile façon « Over View » : icône pastel arrondie à gauche, gros chiffre à droite, libellé en casse normale. */
function Metric({
  label,
  value,
  hint,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: IconName;
  tone?: MetricTone;
}) {
  const palette = metricTones[tone];
  return (
    <div
      className={cx(
        "flex min-w-0 items-center gap-3 overflow-hidden rounded-2xl p-3",
        palette.wash,
      )}
    >
      {icon ? (
        <span
          aria-hidden
          className={cx(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl [&>svg]:h-5 [&>svg]:w-5",
            palette.tile,
          )}
        >
          <Icon name={icon} />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="tabular truncate text-[22px] leading-none font-bold tracking-[-0.03em] text-ink">
          {value}
        </span>
        <span className="mt-1 truncate text-xs font-medium text-muted">{label}</span>
        {hint ? <span className="mt-0.5 truncate text-[10.5px] text-subtle">{hint}</span> : null}
      </div>
    </div>
  );
}

/**
 * Vue d'ensemble de l'équipe OpenCode et de Primeo Link (connecteur Termux).
 * Affichée sur le tableau de bord et dans le module Équipe IA.
 */
export function TeamOverview({
  overview,
  compact = false,
}: {
  overview: OpenCodeOverview;
  compact?: boolean;
}) {
  const { connector, counts, snapshot } = overview;
  const connectorTone = connector?.online ? "success" : connector ? "warning" : "neutral";
  const connectorLabel = connector
    ? connector.online
      ? "Primeo Link en ligne"
      : "Primeo Link hors ligne"
    : "Primeo Link non appairé";

  return (
    <Card aria-label="Équipe IA — Primeo Link">
      <CardHeader
        title="Équipe IA OpenCode"
        description="DG IA, 7 directions et agents opérationnels — conversations et validations via Primeo Link."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={connectorTone} dot>
              {connectorLabel}
            </Badge>
            <Link href="/team" className={buttonClasses({ size: "sm", variant: "secondary" })}>
              Ouvrir l&apos;équipe
              <Icon name="chevron-right" className="h-4 w-4" />
            </Link>
          </div>
        }
      />
      <CardBody className={cx("gap-3.5", compact ? "p-4 sm:p-5" : "p-5 sm:p-6")}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Metric
            label="Agents"
            value={counts.agents}
            hint={`${counts.directions} directions · ${counts.operational} opérationnels`}
            icon="team"
            tone="brand"
          />
          <Metric
            label="Validations"
            value={counts.pendingRequests}
            hint="en attente de décision"
            icon="approvals"
            tone={counts.pendingRequests > 0 ? "warning" : "neutral"}
          />
          <Metric
            label="Permissions"
            value={counts.pendingPermissions}
            hint="outils (once / reject)"
            icon="settings"
            tone={counts.pendingPermissions > 0 ? "accent" : "neutral"}
          />
          <Metric
            label="Missions actives"
            value={counts.missionsActive}
            hint={`${snapshot.missions.length} suivie(s)`}
            icon="missions"
            tone="violet"
          />
        </div>
        <details className="group overflow-hidden rounded-[1.35rem] border border-line/30 bg-surface-muted/50">
          <summary className="no-marker flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-xs font-semibold text-ink">
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden
                className="flex h-7 w-7 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
              >
                <Icon name="info" className="h-4 w-4" />
              </span>
              Détails du workspace et du connecteur
            </span>
            <Icon
              name="chevron-down"
              className="h-4 w-4 text-subtle transition group-open:rotate-180"
            />
          </summary>
          <div className="flex flex-col gap-4 border-t border-line/30 bg-surface-muted/40 px-4 py-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Metric label="Rapports" value={counts.reports} hint="Markdown" icon="reports" />
              <Metric label="Synthèses DG IA" value={counts.syntheses} icon="dashboard" />
              <Metric
                label="Journal"
                value={counts.journalLines}
                hint="lignes d'audit"
                icon="activity"
              />
              <Metric
                label="Décisions partagées"
                value={counts.decisions}
                hint={snapshot.decisions.latest ?? "aucune"}
                icon="check"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-ink">
                  Automatisations ({snapshot.automations.length})
                </h3>
                {snapshot.automations.length === 0 ? (
                  <p className="text-xs text-subtle">Aucune automatisation synchronisée.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {snapshot.automations.map((automation) => (
                      <li
                        key={automation.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-xs shadow-xs"
                      >
                        <span className="truncate text-ink">
                          {automation.name ?? automation.id}
                        </span>
                        <Badge tone={automation.status === "active" ? "success" : "neutral"}>
                          {automation.status ?? "inconnu"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-ink">Serveurs MCP ({snapshot.mcp.length})</h3>
                {snapshot.mcp.length === 0 ? (
                  <p className="text-xs text-subtle">Aucun serveur MCP synchronisé.</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {snapshot.mcp.map((server) => (
                      <li key={server.name}>
                        <Badge tone={server.status === "connected" ? "success" : "neutral"} dot>
                          {server.name} · {server.status ?? "inconnu"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            {snapshot.reports.recent.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-ink">Rapports récents</h3>
                <ul className="flex flex-col gap-1.5">
                  {snapshot.reports.recent.slice(0, 5).map((report) => (
                    <li
                      key={report.path ?? report.title}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-xs shadow-xs"
                    >
                      <span className="text-ink">{report.title}</span>
                      <span className="text-subtle">{frDateTime(report.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed text-subtle">
              {connector
                ? `Connecteur « ${connector.name} »${connector.version ? ` v${connector.version}` : ""} — dernier signe de vie : ${frDateTime(connector.lastSeenAt)}.`
                : "Aucun connecteur appairé : générez un jeton dans le module Équipe IA puis configurez Primeo Link sur Termux."}{" "}
              Rôles : {Object.values(OPENCODE_ROLE_LABELS).join(" · ")}. Dernière synchronisation :{" "}
              {frDateTime(overview.generatedAt)}.
            </p>
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
