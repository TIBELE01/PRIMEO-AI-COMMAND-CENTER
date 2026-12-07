import {
  INDICATOR_LABELS,
  approvalExecutePayloadSchema,
  directorReportPayloadSchema,
  indicatorWatchPayloadSchema,
  kpiSnapshotPayloadSchema,
  meetingMinutesDraftSchema,
  meetingMinutesPayloadSchema,
  meetingRoundPayloadSchema,
  workflowRunPayloadSchema,
  periodicReportPayloadSchema,
  type Indicator,
  type Meeting,
  type MeetingTranscript,
  type AgentSummary,
  type JobKind,
  type NotificationDraft,
} from "@primeo/shared";
import { chunkText, HashingEmbedder, toVectorLiteral, type Embedder } from "@primeo/ai-engine";
import type {
  ExecutiveJobStore,
  JobStore,
  KnowledgeIndexStore,
  RuntimeBudgetStatus,
} from "@primeo/integrations/supabase";
import type { ApprovedActionResult } from "@primeo/agent-system";
import { OrchestrationError, type Orchestrator } from "../engine/orchestrator";
import type { TraceSink } from "../engine/types";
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
  /** Rapports des directeurs (P72), mesures de performance (P73), comptes-rendus (P74), alertes (P75). */
  executive: ExecutiveJobStore;
  /** Invoque un agent (kill switch, quotas et contrôle des sorties s'appliquent). */
  invokeAgent(
    request: { agentId: string; message: string },
    options: { signal?: AbortSignal },
  ): Promise<{ reply: string }>;
  /** Tours de parole d'une réunion de direction (P74). */
  meetings: MeetingRoundPort;
  /** Exécution d'un workflow n8n (P76) ; absent : les demandes échouent avec un message clair. */
  runWorkflow?: (runId: string, trace: TraceSink) => Promise<{ status: string; waiting?: boolean }>;
  /**
   * Quand défini, les dépassements de seuil, anomalies et budgets deviennent des alertes du centre
   * d'alertes (qui notifie lui-même les dirigeants) au lieu de simples notifications.
   */
  raiseAlert?: ExecutiveJobStore["raiseAlert"];
  /** `true` quand la publication d'un rapport notifie déjà les dirigeants (base de données). */
  publishReportNotifies?: boolean;
}

export interface MeetingRoundPort {
  /** Salle de la réunion (directeurs actifs présents) ; `null` si elle n'existe plus. */
  loadRoom(meetingId: string): Promise<unknown | null>;
  /** Fait parler les directeurs à tour de rôle ; renvoie le nombre de prises de parole effectives. */
  runRound(
    room: unknown,
    trigger: { replyTo?: string; mentions: string[]; instruction?: string },
    options: { signal?: AbortSignal },
  ): Promise<{ spoke: number; passed: number }>;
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

const REPORT_DAYS = { daily: 1, weekly: 7, monthly: 30 } as const;
const REPORT_PROMPT_FACTS_CHARS = 8_000;
const MINUTES_TRANSCRIPT_CHARS = 30_000;

const parisDate = (date: Date): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(date);

/** Première phrase ou paragraphe, borné : sert de résumé quand l'agent n'en fournit pas. */
export function summarize(text: string, max = 280): string {
  const body = text
    .replace(/^#+\s.*$/gm, "")
    .replace(/[*_`>]/g, "")
    .trim();
  const first = body.split(/\n{2,}/).find((part) => part.trim().length > 0) ?? body;
  const flat = first.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Extrait le premier objet JSON d'une réponse de modèle (avec ou sans bloc de code). */
export function extractJsonObject(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function buildDirectorReportPrompt(input: {
  agentName: string;
  period: "daily" | "weekly" | "monthly";
  start: string;
  end: string;
  facts: unknown;
}): string {
  const facts = JSON.stringify(input.facts, null, 2).slice(0, REPORT_PROMPT_FACTS_CHARS);
  return [
    "[Moteur de rapports automatiques]",
    `Rédige ton rapport ${PERIOD_LABELS[input.period]} pour le PDG, couvrant la période du ${input.start} au ${input.end}.`,
    "Respecte le format et le contenu définis dans tes instructions système pour les rapports (structure, sections, ton).",
    "Appuie-toi UNIQUEMENT sur les données de la plateforme ci-dessous et sur ta mémoire ; n'invente aucun chiffre. Si une donnée manque, dis-le.",
    "Commence par un titre de niveau 1, puis une synthèse en deux phrases, puis le détail.",
    "Si un risque, une dérive ou une anomalie mérite l'attention du PDG, signale-le avec l'outil raise_alert.",
    "",
    "Données de la plateforme (JSON) :",
    "```json",
    facts,
    "```",
  ].join("\n");
}

export function buildMinutesPrompt(input: {
  meeting: Meeting;
  transcript: MeetingTranscript;
}): string {
  const { meeting, transcript } = input;
  const log = transcript.messages
    .map((m) => `[${m.sender}] ${m.content}`)
    .join("\n\n")
    .slice(-MINUTES_TRANSCRIPT_CHARS);
  return [
    "[Moteur de réunions] Tu es le secrétaire de séance. Rédige le compte-rendu de la réunion ci-dessous.",
    `Réunion : ${meeting.reference} — ${meeting.title}${meeting.objective ? ` (objectif : ${meeting.objective})` : ""}`,
    "",
    "Participants (id → nom) :",
    ...meeting.participants.map((p) => `- ${p.agentId} → ${p.name} (${p.department})`),
    "",
    "Ordre du jour (id → point) :",
    ...meeting.agenda.map((i) => `- ${i.id} → ${i.position}. ${i.title}`),
    "",
    "Discussion :",
    log,
    "",
    "Réponds UNIQUEMENT par un objet JSON (sans texte autour) de cette forme :",
    '{"summary": "synthèse en 2-3 phrases", "minutes": "compte-rendu détaillé en Markdown", "decisions": ["décision 1"],',
    ' "actions": [{"title": "action concrète", "description": "précisions", "ownerAgentId": "<id d\'un participant>", "dueOn": "AAAA-MM-JJ", "priority": "low|normal|high|critical"}],',
    ' "itemOutcomes": [{"itemId": "<id du point>", "outcome": "conclusion du point"}]}',
    "Règles : ne consigne que ce qui a été dit ; chaque action a un responsable parmi les participants (ids ci-dessus) et, si possible, une échéance ; n'invente ni décision ni action.",
  ].join("\n");
}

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
      if (!deps.publishReportNotifies) {
        await deps.notify({
          type: "report_published",
          severity: "info",
          title: `Rapport ${PERIOD_LABELS[period]} disponible`,
          body: summary,
          linkPath: "/reports",
          entityType: "report",
          entityId: report.id,
        });
      }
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
      if (deps.raiseAlert) {
        const alert = await deps.raiseAlert({
          source: "indicator",
          severity: "warning",
          category: "drift",
          title: `Indicateur hors seuil : ${label}`,
          description: `Valeur actuelle : ${evaluation.value ?? "n/d"} (seuil ${operator === "gt" ? "supérieur à" : "inférieur à"} ${threshold}).`,
          // Une alerte active par indicateur : elle se regroupe tant qu'elle n'est pas traitée.
          dedupeKey: `indicator:${indicator}`,
          link: "/alerts",
          details: { indicator, operator, threshold, value: evaluation.value },
        });
        await trace.warn("alerte", "Seuil franchi : alerte du centre d'alertes.", {
          alertId: alert.id,
        });
        return { breached: true, value: evaluation.value, alertId: alert.id };
      }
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
      if (report.count > 0 && deps.raiseAlert) {
        const critical = report.findings.some((finding) => finding.severity === "critical");
        await deps.raiseAlert({
          source: "system",
          severity: critical ? "critical" : "warning",
          category: "anomaly",
          title: `Contrôle de cohérence : ${report.count} anomalie(s)`,
          description: report.findings
            .slice(0, 5)
            .map((finding) => finding.message)
            .join(" · "),
          dedupeKey: "consistency",
          link: "/operations",
          details: { count: report.count },
        });
      } else if (report.count > 0) {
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

    async director_report({ job, trace, signal }) {
      const payload = directorReportPayloadSchema.parse(job.payload);
      const agent = (await deps.listAgents()).find((a) => a.id === payload.agentId);
      if (!agent || agent.status !== "active") {
        throw new OrchestrationError("Ce directeur n'est plus actif : rapport ignoré.", false);
      }
      const days = REPORT_DAYS[payload.period];
      const end = new Date();
      const start = new Date(end.getTime() - days * 86_400_000);
      const range = { start: parisDate(start), end: parisDate(end) };
      await trace.info("collecte", `Données de ${agent.displayName} (${days} j).`);
      const facts = await deps.executive.periodFacts(agent.id, days);
      const outcome = await deps.invokeAgent(
        {
          agentId: agent.id,
          message: buildDirectorReportPrompt({
            agentName: agent.displayName,
            period: payload.period,
            ...range,
            facts,
          }),
        },
        { ...(signal ? { signal } : {}) },
      );
      const content = outcome.reply.trim();
      if (content.length < 40) {
        throw new OrchestrationError("Le directeur n'a pas produit de rapport exploitable.", true);
      }
      const published = await deps.executive.publishReport({
        agentId: agent.id,
        title: `Rapport ${PERIOD_LABELS[payload.period]} — ${agent.displayName} — ${frDate(end)}`,
        summary: summarize(content),
        content,
        type: payload.reportType ?? payload.period,
        source: "auto",
        periodStart: range.start,
        periodEnd: range.end,
        scheduleId: payload.scheduleId ?? null,
        jobId: job.id,
      });
      await trace.info(
        "publication",
        published.created ? "Rapport soumis au PDG." : "Rapport remplacé.",
        {
          reportId: published.id,
        },
      );
      return { reportId: published.id, created: published.created, agentId: agent.id };
    },

    async kpi_snapshot({ job, trace }) {
      const { force } = kpiSnapshotPayloadSchema.parse(job.payload);
      const result = await deps.executive.snapshotKpis(force ?? false);
      await trace.info("mesure", `${result.measured} indicateur(s) mesuré(s).`);
      return result;
    },

    async meeting_round({ job, trace, signal }) {
      const payload = meetingRoundPayloadSchema.parse(job.payload);
      const room = await deps.meetings.loadRoom(payload.meetingId);
      if (!room) throw new OrchestrationError("La réunion n'a plus de directeur actif.", false);
      await trace.info("reunion", "Tour de parole ouvert.");
      const result = await deps.meetings.runRound(
        room,
        {
          ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
          mentions: payload.mentions,
          ...(payload.instruction ? { instruction: payload.instruction } : {}),
        },
        { ...(signal ? { signal } : {}) },
      );
      await trace.info(
        "reunion",
        `${result.spoke} contribution(s), ${result.passed} tour(s) passé(s).`,
      );
      if (result.spoke === 0 && result.passed === 0) {
        throw new OrchestrationError("Aucun directeur n'a pu répondre.", false);
      }
      return result;
    },

    async meeting_minutes({ job, trace, signal }) {
      const { meetingId } = meetingMinutesPayloadSchema.parse(job.payload);
      const meeting = await deps.executive.getMeeting(meetingId);
      const transcript = await deps.executive.transcript(meetingId);
      const agents = await deps.listAgents();
      const lead =
        findGeneralDirector(agents) ??
        agents.find((a) => meeting.participants.some((p) => p.agentId === a.id));
      if (!lead)
        throw new OrchestrationError("Aucun directeur pour rédiger le compte-rendu.", false);
      await trace.info("compte-rendu", `Rédaction par ${lead.displayName}.`);
      const outcome = await deps.invokeAgent(
        { agentId: lead.id, message: buildMinutesPrompt({ meeting, transcript }) },
        { ...(signal ? { signal } : {}) },
      );
      const parsed = meetingMinutesDraftSchema.safeParse(extractJsonObject(outcome.reply));
      if (!parsed.success) {
        await trace.warn("compte-rendu", "Réponse non conforme au format attendu.", {
          issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")} : ${i.message}`),
        });
        throw new OrchestrationError("Le compte-rendu n'a pas le format attendu.", true);
      }
      const saved = await deps.executive.saveMinutes(meetingId, parsed.data);
      await trace.info("compte-rendu", `${saved.actions} action(s), rapport publié.`, {
        reportId: saved.reportId,
      });
      return saved;
    },

    async workflow_run({ job, trace }) {
      const { runId } = workflowRunPayloadSchema.parse(job.payload);
      if (!deps.runWorkflow) {
        throw new OrchestrationError("Les workflows ne sont pas disponibles sur ce moteur.", false);
      }
      return deps.runWorkflow(runId, trace);
    },

    async budget_check({ trace }) {
      const status = await deps.budgetStatus();
      await trace.info(
        "budget",
        `Dépense du mois : ${status.spentUsd} $ sur ${status.budgetUsd} $ (${status.percent ?? "—"} %).`,
      );
      const month = status.monthStart.slice(0, 7);
      let alerted: "none" | "warning" | "exceeded" = "none";
      if (deps.raiseAlert && status.budgetUsd > 0 && (status.exceeded || status.warning)) {
        alerted = status.exceeded ? "exceeded" : "warning";
        await deps.raiseAlert({
          source: "system",
          severity: status.exceeded ? "critical" : "warning",
          category: "risk",
          title: status.exceeded
            ? "Budget IA du mois dépassé"
            : `Budget IA : ${status.percent} % consommé`,
          description: `${status.spentUsd} $ dépensés pour un budget de ${status.budgetUsd} $.${status.exceeded && status.hardStop ? " L'arrêt strict est activé : les appels aux modèles sont suspendus." : ""}`,
          dedupeKey: `ai-budget:${month}`,
          link: "/operations/costs",
          details: {
            spentUsd: status.spentUsd,
            budgetUsd: status.budgetUsd,
            percent: status.percent,
          },
        });
      } else if (status.budgetUsd > 0 && status.exceeded) {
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
