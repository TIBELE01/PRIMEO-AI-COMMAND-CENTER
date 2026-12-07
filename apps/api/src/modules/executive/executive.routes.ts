import type { ExecutiveStore } from "@primeo/integrations/supabase";
import {
  alertCommentWriteSchema,
  alertDetailSchema,
  alertEscalateWriteSchema,
  alertListSchema,
  alertQualifyWriteSchema,
  alertQuerySchema,
  alertStatusWriteSchema,
  archiveWriteSchema,
  dashboardLayoutResponseSchema,
  dashboardLayoutSchema,
  executiveOverviewSchema,
  idParamsSchema,
  kpiRecordWriteSchema,
  kpiSeriesSchema,
  kpiWriteSchema,
  meetingActionStatusSchema,
  meetingActionWriteSchema,
  meetingCancelSchema,
  meetingCreateSchema,
  meetingItemStatusSchema,
  meetingJobSchema,
  meetingListSchema,
  meetingQuerySchema,
  meetingRoundSchema,
  meetingSchema,
  meetingTranscriptSchema,
  meetingUpdateSchema,
  performanceCompareSchema,
  performanceDaysQuerySchema,
  performanceObjectiveWriteSchema,
  performanceOverviewSchema,
  performanceQuerySchema,
  reportDetailSchema,
  reportExportQuerySchema,
  reportListSchema,
  reportQuerySchema,
  reportReadWriteSchema,
  reportScheduleEnabledWriteSchema,
  reportScheduleWriteSchema,
  reportSchedulesSchema,
  reportStatusWriteSchema,
  REPORT_TYPE_LABELS,
  REPORT_SOURCE_LABELS,
  toCsv,
  type PermissionCode,
  type Report,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type ExecutiveStoreFactory = (accessToken: string) => ExecutiveStore;

const okSchema = z.object({ ok: z.literal(true) }).meta({ id: "ExecutiveOk" });
const idResultSchema = z.object({ id: z.uuid() }).meta({ id: "ExecutiveIdResult" });
const escalationSchema = z
  .object({ missionId: z.uuid().nullable() })
  .meta({ id: "AlertEscalationResult" });
const countSchema = z.object({ applied: z.number() }).meta({ id: "PerformanceDefaultsResult" });
const agentParams = z.object({ agentId: z.uuid() });
const itemParams = z.object({ id: z.uuid(), itemId: z.uuid() });

const exportName = (extension: string) =>
  `rapports-primeo-${new Date().toISOString().slice(0, 10)}.${extension}`;

/**
 * Pilotage exécutif : tableau de bord (P70), rapports (P71–P72), performance (P73), réunions de
 * direction (P74) et centre d'alertes (P75). La base applique les règles (droits, états, limites) ;
 * ici : droits d'accès, formats et présentation.
 */
export const registerExecutiveRoutes: ApiModule<{ createStore: ExecutiveStoreFactory }> = (
  app,
  { requireUser, requirePermission },
  { createStore },
) => {
  const security = [{ bearerAuth: [] }];
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const store = (request: { currentUser: { accessToken: string } | null }) =>
    createStore(request.currentUser!.accessToken);

  // ------------------------------------------------------------------ Tableau de bord (P70)
  {
    const tags = ["Tableau de bord"];
    app.get(
      "/dashboard",
      {
        onRequest: [requireUser],
        schema: {
          tags,
          summary: "Vue d'ensemble de Primeo",
          description:
            "Directions, missions, validations, alertes, rapports, indicateurs, sécurité, budget et réunions. Chaque section n'est présente que si l'utilisateur a le droit de la lire.",
          security,
          response: { 200: executiveOverviewSchema, ...privateErrorResponses() },
        },
      },
      async (request) => store(request).overview(),
    );
    app.get(
      "/dashboard/layout",
      {
        onRequest: [requireUser],
        schema: {
          tags,
          summary: "Mise en page personnelle du tableau de bord",
          security,
          response: { 200: dashboardLayoutResponseSchema, ...privateErrorResponses() },
        },
      },
      async (request) => ({ layout: await store(request).layout() }),
    );
    app.put(
      "/dashboard/layout",
      {
        onRequest: [requireUser],
        schema: {
          tags,
          summary: "Enregistrer la mise en page (widgets visibles, ordre, taille)",
          security,
          body: dashboardLayoutSchema,
          response: { 200: okSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => {
        await store(request).saveLayout(request.body);
        return { ok: true as const };
      },
    );
    app.delete(
      "/dashboard/layout",
      {
        onRequest: [requireUser],
        schema: {
          tags,
          summary: "Rétablir la mise en page par défaut",
          security,
          response: { 200: okSchema, ...privateErrorResponses() },
        },
      },
      async (request) => {
        await store(request).saveLayout(null);
        return { ok: true as const };
      },
    );
  }

  // ------------------------------------------------------------------ Alertes (P75)
  {
    const tags = ["Alertes"];
    const read = guard("alerts.read");
    const manage = guard("alerts.manage");
    app.get(
      "/alerts",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Alertes (actives, clôturées, historique)",
          description:
            "Anomalies, événements, dérives et risques remontés par les agents et la plateforme. Une même alerte répétée est regroupée (compteur d'occurrences).",
          security,
          querystring: alertQuerySchema,
          response: { 200: alertListSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => store(request).listAlerts(request.query),
    );
    app.get(
      "/alerts/:id",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Détail d'une alerte et son historique",
          security,
          params: idParamsSchema,
          response: { 200: alertDetailSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => store(request).getAlert(request.params.id),
    );
    app.post(
      "/alerts/:id/qualify",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Qualifier une alerte (confirmée, fausse alerte, à surveiller)",
          security,
          params: idParamsSchema,
          body: alertQualifyWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => {
        await store(request).qualifyAlert(
          request.params.id,
          request.body.qualification,
          request.body.note,
        );
        return { ok: true as const };
      },
    );
    app.post(
      "/alerts/:id/status",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Traiter une alerte (en traitement, traitée, écartée, rouverte)",
          security,
          params: idParamsSchema,
          body: alertStatusWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => {
        await store(request).setAlertStatus(
          request.params.id,
          request.body.status,
          request.body.note,
          request.body.assigneeAgentId,
        );
        return { ok: true as const };
      },
    );
    app.post(
      "/alerts/:id/comments",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Ajouter une note à l'historique d'une alerte",
          security,
          params: idParamsSchema,
          body: alertCommentWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        await store(request).commentAlert(request.params.id, request.body.note);
        return { ok: true as const };
      },
    );
    app.post(
      "/alerts/:id/escalate",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Escalader une alerte (directeur désigné, mission d'escalade)",
          security,
          params: idParamsSchema,
          body: alertEscalateWriteSchema,
          response: { 200: escalationSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => store(request).escalateAlert(request.params.id, request.body),
    );
  }

  // ------------------------------------------------------------------ Rapports (P71–P72)
  {
    const tags = ["Rapports"];
    const read = guard("reports.read");
    const manage = guard("reports.manage");
    app.get(
      "/reports",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Rapports reçus (filtrables)",
          description:
            "Quotidiens, hebdomadaires, mensuels, par direction : type, direction, auteur, mission, période, recherche plein texte, non lus.",
          security,
          querystring: reportQuerySchema,
          response: { 200: reportListSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => store(request).listReports(request.query),
    );
    app.get(
      "/reports/export",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Exporter les rapports filtrés (Markdown, JSON ou CSV)",
          security,
          querystring: reportExportQuerySchema,
          response: { 200: z.string(), ...privateErrorResponses(400) },
        },
      },
      async (request, reply) => {
        const { format, ...filter } = request.query;
        const reports = store(request);
        const list = await reports.listReports({ ...filter, limit: 100, offset: 0 });
        if (format === "csv") {
          const csv = toCsv(
            ["Titre", "Type", "Direction", "Auteur", "Mission", "Source", "Publié le", "Résumé"],
            list.items.map((r: Report) => [
              r.title,
              REPORT_TYPE_LABELS[r.type],
              r.department?.name,
              r.author?.name,
              r.mission?.reference,
              REPORT_SOURCE_LABELS[r.source],
              r.publishedAt,
              r.summary,
            ]),
          );
          return reply
            .header("Content-Type", "text/csv; charset=utf-8")
            .header("Content-Disposition", `attachment; filename="${exportName("csv")}"`)
            .header("Cache-Control", "private, no-store")
            .send(csv);
        }
        const details = await Promise.all(list.items.map((r: Report) => reports.getReport(r.id)));
        if (format === "json") {
          return reply
            .header("Content-Type", "application/json; charset=utf-8")
            .header("Content-Disposition", `attachment; filename="${exportName("json")}"`)
            .header("Cache-Control", "private, no-store")
            .send(
              JSON.stringify({ exportedAt: new Date().toISOString(), reports: details }, null, 2),
            );
        }
        const markdown = details
          .map((r) =>
            [
              `# ${r.title}`,
              "",
              `- Type : ${REPORT_TYPE_LABELS[r.type]}`,
              `- Auteur : ${r.author?.name ?? "—"}${r.department ? ` (${r.department.name})` : ""}`,
              `- Mission source : ${r.mission ? `${r.mission.reference} — ${r.mission.title}` : "—"}`,
              `- Publié le : ${r.publishedAt ?? "—"}`,
              `- Origine : ${REPORT_SOURCE_LABELS[r.source]}`,
              "",
              r.content,
            ].join("\n"),
          )
          .join("\n\n---\n\n");
        return reply
          .header("Content-Type", "text/markdown; charset=utf-8")
          .header("Content-Disposition", `attachment; filename="${exportName("md")}"`)
          .header("Cache-Control", "private, no-store")
          .send(markdown);
      },
    );
    app.get(
      "/reports/:id",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Lire un rapport avec ses métadonnées",
          security,
          params: idParamsSchema,
          response: { 200: reportDetailSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => store(request).getReport(request.params.id),
    );
    app.put(
      "/reports/:id/read",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Marquer un rapport comme lu ou non lu",
          security,
          params: idParamsSchema,
          body: reportReadWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        await store(request).setReportRead(request.params.id, request.body.read);
        return { ok: true as const };
      },
    );
    app.put(
      "/reports/:id/status",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Archiver ou rétablir un rapport",
          security,
          params: idParamsSchema,
          body: reportStatusWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => {
        await store(request).setReportStatus(request.params.id, request.body.status);
        return { ok: true as const };
      },
    );

    // Génération automatique (P72)
    app.get(
      "/report-schedules",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Calendriers de rapports par directeur",
          security,
          response: { 200: reportSchedulesSchema, ...privateErrorResponses() },
        },
      },
      async (request) => store(request).listReportSchedules(),
    );
    app.post(
      "/report-schedules",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Planifier le rapport périodique d'un directeur",
          description:
            "Le directeur produit son rapport à l'échéance (format et contenu définis par ses instructions système) et le soumet au PDG dans le centre de rapports.",
          security,
          body: reportScheduleWriteSchema,
          response: { 201: idResultSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request, reply) => {
        const id = await store(request).saveReportSchedule(null, request.body);
        return reply.status(201).send({ id });
      },
    );
    app.put(
      "/report-schedules/:id",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Modifier un calendrier de rapport",
          security,
          params: idParamsSchema,
          body: reportScheduleWriteSchema,
          response: { 200: idResultSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => ({
        id: await store(request).saveReportSchedule(request.params.id, request.body),
      }),
    );
    app.put(
      "/report-schedules/:id/enabled",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Activer ou suspendre un calendrier de rapport",
          security,
          params: idParamsSchema,
          body: reportScheduleEnabledWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        await store(request).setReportScheduleEnabled(request.params.id, request.body.enabled);
        return { ok: true as const };
      },
    );
    app.post(
      "/report-schedules/:id/run",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Produire le rapport maintenant",
          description: "Met le traitement en file ; le rapport arrive dans le centre de rapports.",
          security,
          params: idParamsSchema,
          response: { 202: meetingJobSchema, ...privateErrorResponses(404, 409) },
        },
      },
      async (request, reply) => {
        const jobId = await store(request).runReportScheduleNow(request.params.id);
        return reply.status(202).send({ jobId });
      },
    );
    app.delete(
      "/report-schedules/:id",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Supprimer un calendrier de rapport",
          security,
          params: idParamsSchema,
          response: { 200: okSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => {
        await store(request).deleteReportSchedule(request.params.id);
        return { ok: true as const };
      },
    );
  }

  // ------------------------------------------------------------------ Performance (P73)
  {
    const tags = ["Performance"];
    const read = guard("performance.read");
    const manage = guard("performance.manage");
    app.get(
      "/performance",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Objectifs et indicateurs par directeur, direction et entreprise",
          security,
          querystring: performanceQuerySchema,
          response: { 200: performanceOverviewSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => store(request).performance(request.query.includeArchived),
    );
    app.get(
      "/performance/compare",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Comparer les directeurs sur les métriques de la plateforme",
          security,
          querystring: performanceDaysQuerySchema,
          response: { 200: performanceCompareSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => store(request).compare(request.query.days),
    );
    app.get(
      "/performance/kpis/:id/series",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Évolution dans le temps d'un indicateur",
          security,
          params: idParamsSchema,
          querystring: performanceDaysQuerySchema.extend({
            days: z.coerce.number().int().min(1).max(730).default(90),
          }),
          response: { 200: kpiSeriesSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => store(request).kpiSeries(request.params.id, request.query.days),
    );
    app.post(
      "/performance/objectives",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Définir un objectif",
          security,
          body: performanceObjectiveWriteSchema,
          response: { 201: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request, reply) => {
        const id = await store(request).saveObjective(null, request.body);
        return reply.status(201).send({ id });
      },
    );
    app.put(
      "/performance/objectives/:id",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Ajuster un objectif",
          security,
          params: idParamsSchema,
          body: performanceObjectiveWriteSchema,
          response: { 200: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => ({
        id: await store(request).saveObjective(request.params.id, request.body),
      }),
    );
    app.put(
      "/performance/objectives/:id/archive",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Archiver ou restaurer un objectif",
          security,
          params: idParamsSchema,
          body: archiveWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        await store(request).archiveObjective(request.params.id, request.body.archived);
        return { ok: true as const };
      },
    );
    app.post(
      "/performance/kpis",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Définir un indicateur",
          description:
            "Avec une métrique de la plateforme, l'indicateur est mesuré chaque nuit ; sans métrique, saisissez les mesures à la main.",
          security,
          body: kpiWriteSchema,
          response: { 201: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request, reply) => {
        const id = await store(request).saveKpi(null, request.body);
        return reply.status(201).send({ id });
      },
    );
    app.put(
      "/performance/kpis/:id",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Ajuster un indicateur (cible, unité, métrique)",
          security,
          params: idParamsSchema,
          body: kpiWriteSchema,
          response: { 200: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => ({ id: await store(request).saveKpi(request.params.id, request.body) }),
    );
    app.put(
      "/performance/kpis/:id/archive",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Archiver ou restaurer un indicateur",
          security,
          params: idParamsSchema,
          body: archiveWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        await store(request).archiveKpi(request.params.id, request.body.archived);
        return { ok: true as const };
      },
    );
    app.post(
      "/performance/kpis/:id/measurements",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Saisir une mesure",
          security,
          params: idParamsSchema,
          body: kpiRecordWriteSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        const { value, measuredAt, note } = request.body;
        await store(request).recordKpi(request.params.id, value, measuredAt, note);
        return { ok: true as const };
      },
    );
    app.post(
      "/performance/agents/:agentId/defaults",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Appliquer les objectifs et indicateurs par défaut d'un directeur",
          security,
          params: agentParams,
          response: { 200: countSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => ({ applied: await store(request).applyDefaults(request.params.agentId) }),
    );
  }

  // ------------------------------------------------------------------ Réunions de direction (P74)
  {
    const tags = ["Réunions de direction"];
    const read = guard("meetings.read");
    const manage = guard("meetings.manage");
    app.get(
      "/meetings",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Réunions de direction",
          security,
          querystring: meetingQuerySchema,
          response: { 200: meetingListSchema, ...privateErrorResponses(400) },
        },
      },
      async (request) => store(request).listMeetings(request.query),
    );
    app.post(
      "/meetings",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Convoquer une réunion (ordre du jour, directeurs)",
          security,
          body: meetingCreateSchema,
          response: { 201: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request, reply) => {
        const id = await store(request).createMeeting(request.body);
        return reply.status(201).send({ id });
      },
    );
    app.get(
      "/meetings/:id",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Détail d'une réunion : ordre du jour, participants, compte-rendu, actions",
          security,
          params: idParamsSchema,
          response: { 200: meetingSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => store(request).getMeeting(request.params.id),
    );
    app.get(
      "/meetings/:id/transcript",
      {
        onRequest: read,
        schema: {
          tags,
          summary: "Échanges de la réunion",
          security,
          params: idParamsSchema,
          response: { 200: meetingTranscriptSchema, ...privateErrorResponses(404) },
        },
      },
      async (request) => store(request).meetingTranscript(request.params.id),
    );
    app.put(
      "/meetings/:id",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Modifier une réunion planifiée",
          security,
          params: idParamsSchema,
          body: meetingUpdateSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => {
        await store(request).updateMeeting(request.params.id, request.body);
        return { ok: true as const };
      },
    );
    app.post(
      "/meetings/:id/start",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Ouvrir la réunion : premier tour de parole sur le point 1",
          description:
            "Les directeurs contribuent à tour de rôle (en file de traitement) ; l'état de la réunion indique quand le tour est terminé.",
          security,
          params: idParamsSchema,
          response: { 202: meetingJobSchema, ...privateErrorResponses(404, 409) },
        },
      },
      async (request, reply) => {
        const jobId = await store(request).startMeeting(request.params.id);
        return reply.status(202).send({ jobId });
      },
    );
    app.post(
      "/meetings/:id/rounds",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Animer : nouveau tour de parole (point, consigne, directeurs sollicités)",
          security,
          params: idParamsSchema,
          body: meetingRoundSchema,
          response: { 202: meetingJobSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request, reply) => {
        const jobId = await store(request).meetingRound(request.params.id, request.body);
        return reply.status(202).send({ jobId });
      },
    );
    app.put(
      "/meetings/:id/agenda/:itemId",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Clore ou écarter un point de l'ordre du jour",
          security,
          params: itemParams,
          body: meetingItemStatusSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => {
        await store(request).setAgendaItemStatus(
          request.params.itemId,
          request.body.status,
          request.body.outcome,
        );
        return { ok: true as const };
      },
    );
    app.post(
      "/meetings/:id/close",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Clôturer : compte-rendu, décisions et actions",
          description:
            "Un compte-rendu est rédigé à partir de la discussion puis publié dans le centre de rapports.",
          security,
          params: idParamsSchema,
          response: { 202: meetingJobSchema, ...privateErrorResponses(404, 409) },
        },
      },
      async (request, reply) => {
        const jobId = await store(request).closeMeeting(request.params.id);
        return reply.status(202).send({ jobId });
      },
    );
    app.post(
      "/meetings/:id/cancel",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Annuler une réunion (motif obligatoire)",
          security,
          params: idParamsSchema,
          body: meetingCancelSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404, 409) },
        },
      },
      async (request) => {
        await store(request).cancelMeeting(request.params.id, request.body.reason);
        return { ok: true as const };
      },
    );
    app.post(
      "/meetings/:id/actions",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Ajouter une action à la main",
          security,
          params: idParamsSchema,
          body: meetingActionWriteSchema,
          response: { 201: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request, reply) => {
        const id = await store(request).saveMeetingAction(request.params.id, null, request.body);
        return reply.status(201).send({ id });
      },
    );
    app.put(
      "/meetings/:id/actions/:itemId",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Modifier une action ouverte",
          security,
          params: itemParams,
          body: meetingActionWriteSchema,
          response: { 200: idResultSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => ({
        id: await store(request).saveMeetingAction(
          request.params.id,
          request.params.itemId,
          request.body,
        ),
      }),
    );
    app.put(
      "/meeting-actions/:id/status",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Marquer une action faite, annulée ou à refaire",
          security,
          params: idParamsSchema,
          body: meetingActionStatusSchema,
          response: { 200: okSchema, ...privateErrorResponses(400, 404) },
        },
      },
      async (request) => {
        await store(request).setMeetingActionStatus(request.params.id, request.body.status);
        return { ok: true as const };
      },
    );
    app.post(
      "/meeting-actions/:id/mission",
      {
        onRequest: manage,
        schema: {
          tags,
          summary: "Transformer une action en mission",
          security,
          params: idParamsSchema,
          response: {
            201: z.object({ missionId: z.uuid() }).meta({ id: "MeetingActionMission" }),
            ...privateErrorResponses(400, 404, 409),
          },
        },
      },
      async (request, reply) => {
        const missionId = await store(request).meetingActionToMission(request.params.id);
        return reply.status(201).send({ missionId });
      },
    );
  }
};
