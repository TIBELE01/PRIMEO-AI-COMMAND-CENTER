import {
  INDICATOR_LABELS,
  approvalExecutePayloadSchema,
  indicatorWatchPayloadSchema,
  periodicReportPayloadSchema,
  type Indicator,
  type AgentSummary,
  type JobKind,
  type NotificationDraft,
} from "@primeo/shared";
import { chunkText, HashingEmbedder, toVectorLiteral, type Embedder } from "@primeo/ai-engine";
import type {
  JobStore,
  KnowledgeIndexStore,
  RuntimeBudgetStatus,
} from "@primeo/integrations/supabase";
import type { ApprovedActionResult } from "@primeo/agent-system";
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
  /** Mémoire longue durée (P58). */
  knowledge: KnowledgeIndexStore;
  readDocument(fileId: string, maxChars: number): Promise<{ text: string } | null>;
  embedder?: Embedder;
  /** Budget IA du mois (P60). */
  budgetStatus(): Promise<RuntimeBudgetStatus>;
  /** Exécute une action approuvée par le PDG (P63). */
  executeApproval(approvalId: string): Promise<ApprovedActionResult>;
}

const KNOWLEDGE_BATCH = 25;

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
  const embedder = deps.embedder ?? new HashingEmbedder();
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

    async knowledge_index({ trace }) {
      const pending = await deps.knowledge.pending(KNOWLEDGE_BATCH);
      let indexed = 0;
      let chunkTotal = 0;
      const failures: string[] = [];
      for (const source of pending) {
        try {
          let text = source.text;
          if (text === null && source.file_id) {
            text = (await deps.readDocument(source.file_id, 60_000))?.text ?? null;
          }
          const chunks = text ? chunkText(text) : [];
          // Même sans texte exploitable, la source est enregistrée (0 fragment) : elle ne revient pas à chaque passage.
          chunkTotal += await deps.knowledge.replace({
            sourceType: source.source_type,
            sourceId: source.source_id,
            hash: source.source_hash,
            title: source.title,
            agentIds: source.agent_ids,
            chunks: chunks.map((chunk) => ({
              index: chunk.index,
              content: chunk.content,
              embedding: toVectorLiteral(embedder.embed(`${source.title}\n${chunk.content}`)),
            })),
          });
          indexed += 1;
        } catch (error) {
          failures.push(
            `${source.source_type}/${source.source_id} : ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const pruned = await deps.knowledge.prune();
      await trace.info(
        "indexation",
        `${indexed} source(s) indexée(s), ${chunkTotal} fragment(s), ${pruned} retirée(s).`,
        {
          failures: failures.slice(0, 10),
        },
      );
      if (pending.length > 0 && indexed === 0) {
        throw new OrchestrationError(
          `Aucune source n'a pu être indexée : ${failures[0] ?? "erreur inconnue"}`,
          true,
        );
      }
      return {
        indexed,
        chunks: chunkTotal,
        pruned,
        failed: failures.length,
        backlog: pending.length === KNOWLEDGE_BATCH,
        embedder: embedder.name,
      };
    },

    async approval_execute({ job, trace }) {
      const { approvalId } = approvalExecutePayloadSchema.parse(job.payload);
      await trace.info("approbation", `Exécution de l'action approuvée ${approvalId}.`);
      const result = await deps.executeApproval(approvalId);
      if (result.status === "failed") {
        await trace.error("approbation", result.summary);
        throw new OrchestrationError(result.summary, result.retryable);
      }
      await trace.info("approbation", result.summary);
      return { status: result.status, summary: result.summary };
    },

    async budget_check({ trace }) {
      const status = await deps.budgetStatus();
      await trace.info(
        "budget",
        `Dépense du mois : ${status.spentUsd} $ sur ${status.budgetUsd} $ (${status.percent ?? "—"} %).`,
      );
      const month = status.monthStart.slice(0, 7);
      let alerted: "none" | "warning" | "exceeded" = "none";
      if (status.budgetUsd > 0 && status.exceeded) {
        alerted = "exceeded";
        await deps.notify({
          type: "alert",
          severity: "critical",
          title: "Budget IA du mois dépassé",
          body: `${status.spentUsd} $ dépensés pour un budget de ${status.budgetUsd} $.${status.hardStop ? " L'arrêt strict est activé : les appels aux modèles sont suspendus." : ""}`,
          linkPath: "/operations/costs",
          dedupeKey: `ai-budget:exceeded:${month}`,
        });
      } else if (status.budgetUsd > 0 && status.warning) {
        alerted = "warning";
        await deps.notify({
          type: "alert",
          severity: "warning",
          title: `Budget IA : ${status.percent} % consommé`,
          body: `${status.spentUsd} $ dépensés sur ${status.budgetUsd} $ ce mois-ci.`,
          linkPath: "/operations/costs",
          dedupeKey: `ai-budget:warning:${month}`,
        });
      }
      return {
        spentUsd: status.spentUsd,
        budgetUsd: status.budgetUsd,
        percent: status.percent,
        alerted,
      };
    },
  };
}
