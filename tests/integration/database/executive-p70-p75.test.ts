/* eslint-disable @typescript-eslint/no-explicit-any -- résultats JSON de fonctions SQL, vérifiés par les assertions */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  insertAgent,
  insertDepartment,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("P70–P75 — pilotage exécutif", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });

  const as = async (userId: string) => {
    await db.client.query("set local role authenticated");
    await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  };
  const asWorker = async () => {
    await db.client.query("set local role service_role");
    await db.client.query("select set_config('request.jwt.claim.sub', '', true)");
    await db.client.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  };
  const reset = async () => {
    await db.client.query("reset role");
    await db.client.query("select set_config('request.jwt.claim.role', '', true)");
  };
  const rows = async (sql: string, params: unknown[] = []) =>
    (await db.client.query(sql, params)).rows as Record<string, any>[];
  const one = async (sql: string, params: unknown[] = []) => (await rows(sql, params))[0] ?? {};
  const val = async (sql: string, params: unknown[] = []) =>
    Object.values(await one(sql, params))[0];
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };
  const inTx = async (fn: () => Promise<void>) => {
    await db.client.query("begin");
    try {
      await fn();
    } finally {
      await db.client.query("rollback");
    }
  };

  async function world() {
    const boss = await insertUser(db.client, "executive");
    const observer = await insertUser(db.client, "observer");
    const department = await insertDepartment(db.client);
    const agent = await insertAgent(db.client, department, "director");
    const agent2 = await insertAgent(db.client, department, "specialist");
    return { boss, observer, department, agent, agent2 };
  }

  // ---------------------------------------------------------------- P75 alertes
  it("P75 — une alerte agent est dédupliquée, qualifiée, escaladée et historisée", async () => {
    await inTx(async () => {
      const w = await world();
      await asWorker();
      const raised = await val(
        "select public.agent_alert_raise($1, 'warning', 'drift', 'Dérive des coûts', 'Les coûts dépassent la tendance.', null, 'cout-derive') as r",
        [w.agent],
      );
      const first = raised.id as string;
      const again = await val(
        "select public.agent_alert_raise($1, 'critical', 'drift', 'Dérive des coûts', 'Encore plus fort.', null, 'cout-derive') as r",
        [w.agent],
      );
      expect(again.id).toBe(first); // même alerte : compteur d'occurrences, sévérité aggravée
      await reset();
      await as(w.boss);
      const list = await val("select public.alerts_list('{}'::jsonb)");
      expect(list.items).toHaveLength(1);
      expect(list.items[0].occurrences).toBe(2);
      expect(list.items[0].severity).toBe("critical");
      expect(list.counts.critical).toBe(1);

      await db.client.query("select public.alert_qualify($1, 'confirmed', 'Vu avec la finance')", [
        first,
      ]);
      await db.client.query(
        "select public.alert_set_status($1, 'in_progress', 'Pris en charge', $2)",
        [first, w.agent2],
      );
      const esc = await val("select public.alert_escalate($1, $2::jsonb) as r", [
        first,
        JSON.stringify({ note: "À arbitrer", targetAgentId: w.agent2, createMission: true }),
      ]);
      expect(esc).toBeTruthy();
      const detail = await val("select public.alert_get($1)", [first]);
      expect(detail.status).toBe("escalated");
      expect(detail.events.length).toBeGreaterThanOrEqual(4);

      await db.client.query("select public.alert_set_status($1, 'resolved', 'Corrigé', null)", [
        first,
      ]);
      const closed = await val('select public.alerts_list(\'{"scope":"closed"}\'::jsonb)');
      expect(closed.items).toHaveLength(1);
      // L'historique est inaltérable.
      await refused("delete from public.alert_events where alert_id = $1", [first], /./);
    });
  });

  it("P75 — limite d'alertes par heure, accès réservé et alertes système", async () => {
    await inTx(async () => {
      const w = await world();
      await asWorker();
      for (let i = 0; i < 10; i += 1) {
        await db.client.query(
          "select public.agent_alert_raise($1, 'info', 'event', $2, 'Détail', null, $3)",
          [w.agent, `Événement ${i}`, `k${i}`],
        );
      }
      await refused(
        "select public.agent_alert_raise($1, 'info', 'event', 'Onzième', 'Détail', null, 'k11')",
        [w.agent],
        /limite|trop/i,
      );
      await db.client.query(
        "select public.alert_raise_system('system', 'warning', 'anomaly', 'Anomalie système', 'Détail', 'sys1', null, null, null, '{}'::jsonb)",
      );
      await reset();
      await as(w.observer);
      await refused(
        "select public.alert_qualify($1, 'confirmed', 'x')",
        [randomId()],
        /droit|insuffisant|introuvable/i,
      );
      await refused(
        "select public.alert_raise_system('system','info','event','T','D','d',null,null,null,'{}'::jsonb)",
        [],
        /réservé|insuffisant|permission denied/i,
      );
    });
  });

  it("P75 — un arrêt d'urgence ou un contrôle de sortie lève une alerte automatiquement", async () => {
    await inTx(async () => {
      const w = await world();
      // Le moteur consigne un événement de garde-fou (action bloquée par l'arrêt d'urgence).
      await db.client.query(
        "insert into public.safeguard_events (kind, code, agent_id, message) values ('kill_switch', 'agent_halted', $1, 'Action bloquée par l''arrêt d''urgence')",
        [w.agent],
      );
      await reset();
      await as(w.boss);
      const list = await val("select public.alerts_list('{}'::jsonb)");
      expect(list.items.some((a: any) => a.sourceType === "safeguard")).toBe(true);
    });
  });

  // ---------------------------------------------------------------- P73 performance
  it("P73 — objectifs, KPI mesurés, état, archivage et comparaison", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const obj = await val("select public.objective_save(null, $1::jsonb) as id", [
        JSON.stringify({
          agentId: w.agent,
          title: "Livrer à l'heure",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
        }),
      ]);
      const kpi = await val("select public.kpi_save(null, $1::jsonb) as id", [
        JSON.stringify({
          agentId: w.agent,
          objectiveId: obj,
          name: "Taux de ponctualité",
          unit: "%",
          direction: "higher_is_better",
          targetValue: 90,
          metric: "on_time_rate",
          windowDays: 30,
        }),
      ]);
      await db.client.query(
        "select public.kpi_record($1, 70, now() - interval '2 days', 'mesure manuelle')",
        [kpi],
      );
      await db.client.query("select public.kpi_record($1, 95, now(), 'après correction')", [kpi]);
      const overview = await val("select public.performance_overview(false)");
      const scope = overview.scopes.find((s: any) => s.id === w.agent);
      expect(scope.objectives[0].kpis[0].state.status).toBe("on_track");
      const series = await val("select public.kpi_series($1, 30)", [kpi]);
      expect(series.points).toHaveLength(2);
      const compare = await val("select public.performance_compare(30)");
      expect(JSON.stringify(compare)).toContain(w.agent);
      await db.client.query("select public.kpi_archive($1, true)", [kpi]);
      await db.client.query("select public.objective_archive($1, true)", [obj]);
      const after = await val("select public.performance_overview(false)");
      expect(after.scopes.find((s: any) => s.id === w.agent).objectives).toHaveLength(0);
      const withArchived = await val("select public.performance_overview(true)");
      expect(withArchived.scopes.find((s: any) => s.id === w.agent).objectives).toHaveLength(1);
      await reset();
      await as(w.observer);
      await refused(
        "select public.objective_save(null, $1::jsonb)",
        [JSON.stringify({ agentId: w.agent, title: "Interdit" })],
        /droit|insuffisant/i,
      );
    });
  });

  it("P73 — l'instantané nocturne calcule les métriques de la plateforme", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const kpi = await val("select public.kpi_save(null, $1::jsonb) as id", [
        JSON.stringify({
          agentId: w.agent,
          name: "Missions terminées",
          unit: "missions",
          direction: "higher_is_better",
          targetValue: 3,
          metric: "missions_completed",
          windowDays: 30,
        }),
      ]);
      await reset();
      await asWorker();
      await db.client.query("select public.performance_snapshot(true)");
      await reset();
      await as(w.boss);
      const series = await val("select public.kpi_series($1, 7)", [kpi]);
      expect(series.points.length).toBeGreaterThanOrEqual(1);
      expect(Number(series.points[0].value)).toBe(0);
    });
  });

  // ---------------------------------------------------------------- P71–P72 rapports
  it("P71 — un rapport publié est lisible, filtrable, marquable lu et archivable", async () => {
    await inTx(async () => {
      const w = await world();
      await asWorker();
      const published = await val(
        "select public.report_publish($1, 'Rapport hebdo ventes', 'Résumé court', 'Contenu détaillé du rapport', 'weekly', null, 'agent', null, null, null, null) as r",
        [w.agent],
      );
      expect(published.created).toBe(true);
      await reset();
      await as(w.boss);
      const list = await val('select public.reports_list(\'{"types":["weekly"]}\'::jsonb)');
      expect(list.items).toHaveLength(1);
      expect(list.unread).toBe(1);
      const id = list.items[0].id;
      const full = await val("select public.report_get($1)", [id]);
      expect(full.content).toContain("Contenu détaillé");
      expect(full.author?.id ?? full.authorAgentId).toBeTruthy();
      await db.client.query("select public.report_set_read($1, true)", [id]);
      expect(
        await val("select (public.reports_list('{\"unread\":true}'::jsonb)->>'total')::int"),
      ).toBe(0);
      await db.client.query("select public.report_set_status($1, 'archived')", [id]);
      expect(await val("select (public.reports_list('{}'::jsonb)->>'total')::int")).toBe(0);
      expect(
        await val(
          "select (public.reports_list('{\"status\":\"archived\"}'::jsonb)->>'total')::int",
        ),
      ).toBe(1);
      await reset();
      await as(w.observer);
      await refused("select public.report_set_status($1, 'published')", [id], /droit|insuffisant/i);
    });
  });

  it("P72 — la planification crée un traitement par directeur, et un rapport automatique remplace le précédent de la période", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const schedule = await val("select public.report_schedule_save(null, $1::jsonb) as id", [
        JSON.stringify({
          agentId: w.agent,
          period: "weekly",
          weekday: 1,
          runTime: "08:00",
          timezone: "Europe/Paris",
        }),
      ]);
      const listed = await val("select public.report_schedules_list() as r");
      expect(listed.items.find((i: any) => i.agentId === w.agent).schedules).toHaveLength(1);
      // Un second calendrier pour le même directeur et la même période est refusé.
      await refused(
        "select public.report_schedule_save(null, $1::jsonb)",
        [JSON.stringify({ agentId: w.agent, period: "weekly", weekday: 2, runTime: "09:00" })],
        /existe|déjà|unique/i,
      );
      await db.client.query("select public.report_schedule_run_now($1)", [schedule]);
      const jobs = await rows(
        "select kind, agent_id from public.jobs where kind = 'director_report'",
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.agent_id).toBe(w.agent);

      await reset();
      await asWorker();
      const a = await val(
        "select public.report_publish($1, 'Rapport hebdo', 'Premier', 'Premier contenu du rapport', 'weekly', null, 'auto', '2026-03-02', '2026-03-08', null, null) as r",
        [w.agent],
      );
      const b = await val(
        "select public.report_publish($1, 'Rapport hebdo', 'Second', 'Second contenu du rapport', 'weekly', null, 'auto', '2026-03-02', '2026-03-08', null, null) as r",
        [w.agent],
      );
      expect(b.id).toBe(a.id);
      expect(b.created).toBe(false);
      expect(
        await val("select count(*)::int from public.reports where author_agent_id = $1", [w.agent]),
      ).toBe(1);
      const facts = await val("select public.agent_period_facts($1, 7)", [w.agent]);
      expect(facts).toBeTruthy();
    });
  });

  // ---------------------------------------------------------------- P74 réunions
  it("P74 — convocation, tours de parole, compte-rendu publié et actions transformées en missions", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const id = await val("select public.meeting_create($1::jsonb) as id", [
        JSON.stringify({
          title: "Revue stratégique T1",
          objective: "Arbitrer les priorités",
          agentIds: [w.agent, w.agent2],
          agenda: [{ title: "Budget" }, { title: "Recrutement", description: "Postes ouverts" }],
        }),
      ]);
      const created = await val("select public.meeting_get($1)", [id]);
      expect(created.status).toBe("planned");
      expect(created.participants).toHaveLength(2);
      expect(created.agenda).toHaveLength(2);
      await db.client.query("select public.meeting_update($1, $2::jsonb)", [
        id,
        JSON.stringify({ title: "Revue stratégique T1 (maj)" }),
      ]);

      // Clôturer sans tour de parole est refusé.
      await db.client.query("select public.meeting_start($1)", [id]);
      const started = await val("select public.meeting_get($1)", [id]);
      expect(started.status).toBe("in_progress");
      expect(started.busy).toBe(true);
      await refused(
        'select public.meeting_round($1, \'{"instruction":"Suite"}\'::jsonb)',
        [id],
        /déjà en cours/i,
      );
      await refused("select public.meeting_close($1)", [id], /en cours|contribué/i);

      // Le tour se termine : la réunion est libérée.
      const jobId = started.busyJobId;
      await reset();
      await db.client.query(
        "update public.jobs set status = 'succeeded', finished_at = now() where id = $1",
        [jobId],
      );
      await as(w.boss);
      const after = await val("select public.meeting_get($1)", [id]);
      expect(after.busy).toBe(false);
      expect(after.roundsCount).toBe(1);

      await db.client.query("select public.meeting_close($1)", [id]);
      expect((await val("select public.meeting_get($1)", [id])).status).toBe("closing");

      const minutesJob = (await val("select public.meeting_get($1)", [id])).busyJobId;
      await reset();
      await asWorker();
      const saved = await val("select public.meeting_minutes_save($1, $2::jsonb) as r", [
        id,
        JSON.stringify({
          summary: "Priorités arrêtées pour le trimestre.",
          minutes: "## Compte-rendu\n\nBudget validé, recrutement reporté.",
          decisions: ["Budget validé", "Recrutement reporté"],
          actions: [
            {
              title: "Préparer le plan budgétaire",
              ownerAgentId: w.agent,
              dueOn: "2099-01-31",
              priority: "high",
            },
            {
              title: "Action sans responsable valide",
              ownerAgentId: "00000000-0000-0000-0000-000000000000",
            },
          ],
        }),
      ]);
      expect(saved.actions).toBe(2);
      await db.client.query(
        "update public.jobs set status = 'succeeded', finished_at = now() where id = $1",
        [minutesJob],
      );
      await reset();
      await as(w.boss);
      const done = await val("select public.meeting_get($1)", [id]);
      expect(done.status).toBe("completed");
      expect(done.decisions).toHaveLength(2);
      expect(done.reportId).toBeTruthy();
      const reports = await val('select public.reports_list(\'{"source":"meeting"}\'::jsonb)');
      expect(reports.items).toHaveLength(1);

      const withOwner = done.actions.find((a: any) => a.ownerAgentId);
      const mission = await val("select public.meeting_action_to_mission($1) as id", [
        withOwner.id,
      ]);
      expect(mission).toBeTruthy();
      const orphan = done.actions.find((a: any) => !a.ownerAgentId);
      await refused("select public.meeting_action_to_mission($1)", [orphan.id], /responsable/i);
      await db.client.query("select public.meeting_action_set_status($1, 'done')", [orphan.id]);
      const list = await val("select public.meetings_list('{}'::jsonb)");
      expect(list.counts.completed).toBe(1);
    });
  });

  it("P74 — annulation motivée, modification refusée après le lancement, accès contrôlé", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const id = await val("select public.meeting_create($1::jsonb) as id", [
        JSON.stringify({
          title: "Point rapide",
          agentIds: [w.agent, w.agent2],
          agenda: [{ title: "Sujet unique" }],
        }),
      ]);
      await refused(
        "select public.meeting_create($1::jsonb)",
        [JSON.stringify({ title: "Seul", agentIds: [w.agent], agenda: [{ title: "X" }] })],
        /2 à 12|directeurs/i,
      );
      await refused("select public.meeting_cancel($1, '')", [id], /motif/i);
      await db.client.query("select public.meeting_start($1)", [id]);
      await refused(
        'select public.meeting_update($1, \'{"title":"Autre titre"}\'::jsonb)',
        [id],
        /lancée/i,
      );
      await db.client.query("select public.meeting_cancel($1, 'Reportée à la semaine prochaine')", [
        id,
      ]);
      expect((await val("select public.meeting_get($1)", [id])).status).toBe("cancelled");
      await reset();
      await as(w.observer);
      await refused("select public.meeting_start($1)", [id], /droit|insuffisant/i);
    });
  });

  // ---------------------------------------------------------------- P70 tableau de bord
  it("P70 — la vue d'ensemble agrège les sections autorisées et la mise en page est personnelle", async () => {
    await inTx(async () => {
      const w = await world();
      await asWorker();
      await db.client.query(
        "select public.agent_alert_raise($1, 'warning', 'risk', 'Risque fournisseur', 'Détail', null, 'r1')",
        [w.agent],
      );
      await db.client.query(
        "select public.report_publish($1, 'Rapport du jour', 'Résumé', 'Contenu du rapport quotidien', 'daily', null, 'agent', null, null, null, null)",
        [w.agent],
      );
      await reset();
      await as(w.boss);
      const o = await val("select public.executive_overview()");
      for (const key of [
        "directions",
        "missions",
        "approvals",
        "alerts",
        "reports",
        "kpis",
        "safeguards",
        "budget",
        "meetings",
      ]) {
        expect(o, key).toHaveProperty(key);
      }
      expect(o.alerts.active).toBe(1);
      expect(o.reports.items).toHaveLength(1);
      expect(o.directions.length).toBeGreaterThanOrEqual(1);

      // L'observateur ne voit que ce que ses droits permettent.
      await reset();
      await as(w.observer);
      const limited = await val("select public.executive_overview()");
      expect(Object.keys(limited)).toEqual(["generatedAt"]);
      expect(limited).not.toHaveProperty("missions");
      expect(limited).not.toHaveProperty("alerts");
      expect(limited).not.toHaveProperty("safeguards");
      expect(limited).not.toHaveProperty("budget");

      await reset();
      await as(w.boss);
      expect(await val("select public.dashboard_layout_get()")).toBeNull();
      const layout = {
        widgets: [
          { id: "alerts", visible: true, size: "full" },
          { id: "missions", visible: false, size: "half" },
        ],
      };
      await db.client.query("select public.dashboard_layout_save($1::jsonb)", [
        JSON.stringify(layout),
      ]);
      expect(await val("select public.dashboard_layout_get()")).toEqual(layout);
      await refused(
        "select public.dashboard_layout_save($1::jsonb)",
        [JSON.stringify({ widgets: [{ id: "inconnu", visible: true }] })],
        /invalide/i,
      );
      await refused(
        "select public.dashboard_layout_save($1::jsonb)",
        [
          JSON.stringify({
            widgets: [
              { id: "alerts", visible: true },
              { id: "alerts", visible: true },
            ],
          }),
        ],
        /double/i,
      );
      await db.client.query("select public.dashboard_layout_save(null)");
      expect(await val("select public.dashboard_layout_get()")).toBeNull();
    });
  });
});

function randomId(): string {
  return crypto.randomUUID();
}
