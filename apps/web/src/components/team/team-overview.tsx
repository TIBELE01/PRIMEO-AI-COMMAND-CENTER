import { OPENCODE_ROLE_LABELS, type OpenCodeOverview } from "@primeo/shared";
import { Badge, Card, CardBody, CardHeader, buttonClasses } from "@primeo/ui";
import Link from "next/link";

const frDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "—";

function Metric({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-line/80 bg-surface-muted/50 px-4 py-3">
      <span className="text-xs font-medium uppercase tracking-wide text-subtle">{label}</span>
      <span className="tabular text-2xl font-semibold tracking-tight text-ink">{value}</span>
      {hint ? <span className="text-xs text-subtle">{hint}</span> : null}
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
        title="Équipe IA OpenCode (24 agents)"
        description={`DG IA en interlocuteur principal, 7 directions et ${counts.operational} agents opérationnels. Les conversations et validations passent par Primeo Link, connecteur sortant sur Termux.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={connectorTone} dot>
              {connectorLabel}
            </Badge>
            <Link href="/team" className={buttonClasses({ size: "sm", variant: "secondary" })}>
              Ouvrir l&apos;équipe
            </Link>
          </div>
        }
      />
      <CardBody>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Metric
            label="Agents"
            value={counts.agents}
            hint={`DG IA · ${counts.directions} directions · ${counts.operational} opérationnels`}
          />
          <Metric
            label="Validations"
            value={counts.pendingRequests}
            hint="demandes en attente de votre décision"
          />
          <Metric
            label="Permissions"
            value={counts.pendingPermissions}
            hint="outils en attente (once / reject)"
          />
          <Metric
            label="Missions actives"
            value={counts.missionsActive}
            hint={`${snapshot.missions.length} mission(s) suivie(s)`}
          />
        </div>
        {!compact ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label="Rapports" value={counts.reports} hint="fichiers Markdown" />
              <Metric label="Synthèses DG IA" value={counts.syntheses} />
              <Metric label="Journal" value={counts.journalLines} hint="lignes d'audit locales" />
              <Metric
                label="Décisions partagées"
                value={counts.decisions}
                hint={snapshot.decisions.latest ?? "aucune"}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-ink">
                  Automatisations ({snapshot.automations.length})
                </h3>
                {snapshot.automations.length === 0 ? (
                  <p className="text-sm text-subtle">Aucune automatisation synchronisée.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {snapshot.automations.map((automation) => (
                      <li
                        key={automation.id}
                        className="flex items-center justify-between gap-2 text-sm"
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
                <h3 className="text-sm font-semibold text-ink">
                  Serveurs MCP ({snapshot.mcp.length})
                </h3>
                {snapshot.mcp.length === 0 ? (
                  <p className="text-sm text-subtle">Aucun serveur MCP synchronisé.</p>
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
                <h3 className="text-sm font-semibold text-ink">Rapports récents</h3>
                <ul className="flex flex-col gap-1.5">
                  {snapshot.reports.recent.slice(0, 5).map((report) => (
                    <li
                      key={report.path ?? report.title}
                      className="flex flex-wrap items-center justify-between gap-2 text-sm"
                    >
                      <span className="text-ink">{report.title}</span>
                      <span className="text-xs text-subtle">{frDateTime(report.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
        <p className="text-xs text-subtle">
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
