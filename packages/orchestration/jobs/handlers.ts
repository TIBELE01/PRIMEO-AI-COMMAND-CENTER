import {
  INDICATOR_LABELS,
  indicatorWatchPayloadSchema,
  periodicReportPayloadSchema,
  type Indicator,
  type AgentSummary,
  type JobKind,
  type NotificationDraft,
} from "@primeo/shared";
import type { JobStore } from "@primeo/integrations/supabase";
import { OrchestrationError, type Orchestrator } from "../engine/orchestrator";
import { findGeneralDirector } from "../engine/router";
import type { JobHandler } from "./runner";

export interface HandlerDeps {
  jobs: JobStore;
  orchestrator: Orchestrator;
  /** Notifie les dirigeants (centre de notifications). */
  notify(draft: NotificationDraft): Promise<{ recipients: number }>;
  /** Publie un rapport dans la bibliothèque ; l'auteur est un agent actif (direction générale). */
  publishReport(input: {
    agentId: string;
    title: string;
    summary: string;
    content: string;
    reportType: "daily" | "weekly" | "monthly";
  }): Promise<{ id: string }>;
  listAgents: () => Promise<AgentSummary[]>;
}

const PERIOD_LABELS = { daily: "quotidien", weekly: "hebdomadaire", monthly: "mensuel" } as const;
const REPORT_INDICATORS: Indicator[] = [
  "late_missions",
  "blocked_missions",
  "awaiting_validation",
  "failed_jobs_24h",
  "on_time_rate_30d",
];

const frDate = (date: Date): string =>
  date.toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Paris",
  });

export function createJobHandlers(deps: HandlerDeps): Record<JobKind, JobHandler> {
  return {
    async orchestrate({ job, trace, signal }) {
      const outcome = await deps.orchestrator.run(job.payload.request, trace, { signal });
      return {
        decision: {
          agents: outcome.decision.agents.map((agent) => ({
            agentId: agent.agentId,
            name: agent.displayName,
            role: agent.role,
          })),
          skippedReason: outcome.decision.skippedReason ?? null,
        },
        invocations: outcome.invocations,
      };
    },

    async periodic_report({ job, trace }) {
      const { period } = periodicReportPayloadSchema.parse(job.payload);
      await trace.info("collecte", `Collecte des indicateurs (${PERIOD_LABELS[period]}).`);
      const values = await Promise.all(
        REPORT_INDICATORS.map(async (indicator) => ({
          indicator,
          label: INDICATOR_LABELS[indicator],
          value: (await deps.jobs.evaluateIndicator(indicator, "gt", Number.MAX_SAFE_INTEGER))
            .value,
        })),
      );
      const consistency = await deps.jobs.consistency();
      const director = findGeneralDirector(await deps.listAgents());
      if (!director)
        throw new OrchestrationError(
          "Aucun directeur général actif pour signer le rapport.",
          false,
        );
      const today = frDate(new Date());
      const lines = values.map((entry) => `- ${entry.label} : ${entry.value ?? "n/d"}`);
      const content = [
        `# Rapport ${PERIOD_LABELS[period]} — ${today}`,
        "",
        "Rapport généré automatiquement par le planificateur à partir des données de la plateforme (aucune interprétation par un modèle).",
        "",
        "## Indicateurs",
        ...lines,
        "",
        "## Contrôle de cohérence",
        consistency.count === 0
          ? "Aucune anomalie détectée."
          : [
              `${consistency.count} anomalie(s) :`,
              ...consistency.findings.slice(0, 20).map((f) => `- [${f.severity}] ${f.message}`),
            ].join("\n"),
      ].join("\n");
      const summary = `${values
        .map((v) => `${v.label} : ${v.value ?? "n/d"}`)
        .slice(0, 3)
        .join(" · ")} · ${consistency.count} anomalie(s)`;
      const report = await deps.publishReport({
        agentId: director.id,
        title: `Rapport ${PERIOD_LABELS[period]} du ${today}`,
        summary,
        content,
        reportType: period,
      });
      await trace.info("publication", "Rapport publié.", { reportId: report.id });
      await deps.notify({
        type: "report_published",
        severity: "info",
        title: `Rapport ${PERIOD_LABELS[period]} disponible`,
        body: summary,
        linkPath: "/reports",
        entityType: "report",
        entityId: report.id,
      });
      return {
        reportId: report.id,
        period,
        indicators: Object.fromEntries(values.map((v) => [v.indicator, v.value])),
      };
    },

    async indicator_watch({ job, trace }) {
      const { indicator, operator, threshold } = indicatorWatchPayloadSchema.parse(job.payload);
      const evaluation = await deps.jobs.evaluateIndicator(indicator, operator, threshold);
      const label = INDICATOR_LABELS[indicator];
      await trace.info(
        "mesure",
        `${label} = ${evaluation.value ?? "n/d"} (seuil ${operator === "gt" ? ">" : "<"} ${threshold}).`,
        { ...evaluation },
      );
      if (!evaluation.breached) return { breached: false, value: evaluation.value };
      const day = new Date().toISOString().slice(0, 10);
      const sent = await deps.notify({
        type: "alert",
        severity: "warning",
        title: `Indicateur hors seuil : ${label}`,
        body: `Valeur actuelle : ${evaluation.value ?? "n/d"} (seuil ${operator === "gt" ? "supérieur à" : "inférieur à"} ${threshold}).`,
        linkPath: "/operations",
        // Une alerte par jour et par indicateur : pas de spam à chaque contrôle.
        dedupeKey: `indicator:${indicator}:${day}`,
      });
      await trace.warn("alerte", "Seuil franchi : dirigeants notifiés.", {
        recipients: sent.recipients,
      });
      return { breached: true, value: evaluation.value, notified: sent.recipients };
    },

    async consistency_check({ trace }) {
      const report = await deps.jobs.consistency();
      await trace.info("controle", `${report.count} anomalie(s) détectée(s).`, {
        findings: report.findings.slice(0, 20),
      });
      if (report.count > 0) {
        const critical = report.findings.some((finding) => finding.severity === "critical");
        const day = new Date().toISOString().slice(0, 10);
        await deps.notify({
          type: "alert",
          severity: critical ? "critical" : "warning",
          title: `Contrôle de cohérence : ${report.count} anomalie(s)`,
          body: report.findings
            .slice(0, 3)
            .map((finding) => finding.message)
            .join(" · "),
          linkPath: "/operations",
          dedupeKey: `consistency:${day}`,
        });
      }
      return { count: report.count, findings: report.findings.slice(0, 50) };
    },
  };
}
