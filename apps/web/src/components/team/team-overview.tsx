import { OPENCODE_ROLE_LABELS, type OpenCodeOverview } from "@primeo/shared";
import { Badge, Card, CardBody, CardHeader, buttonClasses, Icon } from "@primeo/ui";
import Link from "next/link";

const frDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "—";

function Metric({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "neutral" | "brand" | "accent" | "warning" | "success";
}) {
  const tones = {
    neutral: "text-ink",
    brand: "text-brand-ink",
    accent: "text-accent-ink",
    warning: "text-warning-ink",
    success: "text-success-ink",
  } as const;
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-surface-muted px-3 py-2.5">
      <span className="truncate text-[11px] font-medium text-muted">{label}</span>
      <span className={`tabular text-xl leading-tight font-semibold tracking-tight ${tones[tone]}`}>
        {value}
      </span>
      {hint ? <span className="truncate text-[11px] text-subtle">{hint}</span> : null}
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
        eyebrow="AI Team"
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
      <CardBody className="gap-3">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Metric
            label="Agents"
            value={counts.agents}
            hint={`${counts.directions} directions · ${counts.operational} opérationnels`}
            tone="brand"
          />
          <Metric
            label="Validations"
            value={counts.pendingRequests}
            hint="en attente de décision"
            tone={counts.pendingRequests > 0 ? "warning" : "neutral"}
          />
          <Metric
            label="Permissions"
            value={counts.pendingPermissions}
            hint="outils (once / reject)"
            tone={counts.pendingPermissions > 0 ? "warning" : "neutral"}
          />
          <Metric
            label="Missions actives"
            value={counts.missionsActive}
            hint={`${snapshot.missions.length} suivie(s)`}
            tone="accent"
          />
        </div>
        {!compact ? (
          <details className="group rounded-xl border border-line/70 bg-surface">
            <summary className="no-marker flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-ink">
              <span className="inline-flex items-center gap-2">
                <Icon name="info" className="h-4 w-4 text-subtle" />
                Détails du workspace et du connecteur
              </span>
              <Icon
                name="chevron-down"
                className="h-4 w-4 text-subtle transition group-open:rotate-180"
              />
            </summary>
            <div className="flex flex-col gap-4 border-t border-line/70 px-3.5 py-3.5">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <Metric label="Rapports" value={counts.reports} hint="Markdown" />
                <Metric label="Synthèses DG IA" value={counts.syntheses} />
                <Metric label="Journal" value={counts.journalLines} hint="lignes d'audit" />
                <Metric
                  label="Décisions partagées"
                  value={counts.decisions}
                  hint={snapshot.decisions.latest ?? "aucune"}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold text-ink">
                    Automatisations ({snapshot.automations.length})
                  </h3>
                  {snapshot.automations.length === 0 ? (
                    <p className="text-xs text-subtle">Aucune automatisation synchronisée.</p>
                  ) : (
                    <ul className="flex flex-col gap-1.5">
                      {snapshot.automations.map((automation) => (
                        <li
                          key={automation.id}
                          className="flex items-center justify-between gap-2 text-xs"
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
                  <h3 className="text-xs font-semibold text-ink">
                    Serveurs MCP ({snapshot.mcp.length})
                  </h3>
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
                  <h3 className="text-xs font-semibold text-ink">Rapports récents</h3>
                  <ul className="flex flex-col gap-1.5">
                    {snapshot.reports.recent.slice(0, 5).map((report) => (
                      <li
                        key={report.path ?? report.title}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-ink">{report.title}</span>
                        <span className="text-subtle">{frDateTime(report.updatedAt)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </details>
        ) : null}
        <p className="text-[11px] leading-relaxed text-subtle">
          {connector
            ? `Connecteur « ${connector.name} »${connector.version ? ` v${connector.version}` : ""} — dernier signe de vie : ${frDateTime(connector.lastSeenAt)}.`
            : "Aucun connecteur appairé : générez un jeton dans le module Équipe IA puis configurez Primeo Link sur Termux."}{" "}
          Rôles : {Object.values(OPENCODE_ROLE_LABELS).join(" · ")}. Dernière synchronisation :{" "}
          {frDateTime(overview.generatedAt)}.
        </p>
      </CardBody>
    </Card>
  );
}
