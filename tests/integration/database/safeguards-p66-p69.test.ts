/* eslint-disable @typescript-eslint/no-explicit-any -- résultats JSON de fonctions SQL, vérifiés par les assertions */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  inRollback,
  insertAgent,
  insertDepartment,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("P66–P69 — garde-fous en base", () => {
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
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };

  async function world() {
    const boss = await insertUser(db.client, "executive");
    const observer = await insertUser(db.client, "observer");
    const department = await insertDepartment(db.client);
    const agent = await insertAgent(db.client, department, "director");
    const other = await insertAgent(db.client, department);
    return { boss, observer, department, agent, other };
  }
  const check = async (agent: string, purpose = "model_call") =>
    (await one("select public.agent_safeguard_check($1, null, $2) as r", [agent, purpose])).r;
  const usage = (agent: string, cost = 0.01) =>
    db.client.query(
      `insert into public.ai_usage (agent_id, provider, model, input_tokens, output_tokens, cost_usd, succeeded)
       values ($1, 'anthropic', 'modele-test', 10, 10, $2, true)`,
      [agent, cost],
    );
  const queuedJob = async (agent: string | null, kind = "orchestrate") =>
    (
      await one(
        `insert into public.jobs (kind, title, priority, max_attempts, agent_id)
         values ($1, 'Tâche de test', 1, 3, $2) returning id`,
        [kind, agent],
      )
    ).id as string;

  // ---------------------------------------------------------------- P67
  it("P67 — arrêt d'un agent : appels, outils et tâches bloqués, puis levée réversible", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, other } = await world();
      const job = await queuedJob(agent);
      await as(boss);
      expect((await check(agent)).allowed).toBe(true);
      const activated = (
        await one("select public.kill_switch_activate('agent', $1, 'Dérive constatée') as r", [
          agent,
        ])
      ).r;
      expect(activated.id).toBeTruthy();

      // Immédiat : le prochain appel est refusé, l'autre agent continue.
      const blocked = await check(agent);
      expect(blocked).toMatchObject({ allowed: false, code: "kill_switch", scope: "agent" });
      expect(blocked.message).toContain("Dérive constatée");
      expect((await check(other)).allowed).toBe(true);

      // Outil refusé et journalisé.
      const tool = (
        await one(
          "select public.tool_begin($1, null, null, 'create_task', 'tasks.create', 'write', 'real', '{}'::jsonb) as r",
          [agent],
        )
      ).r;
      expect(tool.allowed).toBe(false);
      expect(tool.reason).toContain("Arrêt d'urgence");

      // La tâche de l'agent reste en file : le moteur ne la prend pas.
      await reset();
      await asWorker();
      const claimed = await one("select public.job_claim('w1', array['orchestrate']) as r");
      expect(claimed.r?.id).not.toBe(job);
      await reset();

      // Journal, notification, historique.
      const log = await rows(
        "select action, outcome from public.activity_logs where action in ('killswitch.activated','killswitch.blocked') order by id",
      );
      expect(log.map((l) => l.action)).toContain("killswitch.activated");
      expect(log.map((l) => l.action)).toContain("killswitch.blocked");

      // Un second arrêt sur la même cible est refusé.
      await as(boss);
      await refused(
        "select public.kill_switch_activate('agent', $1, 'Encore')",
        [agent],
        /déjà actif/,
      );

      // Levée motivée : tout reprend.
      await one("select public.kill_switch_release($1, 'Vérifié, reprise') as r", [activated.id]);
      expect((await check(agent)).allowed).toBe(true);
      const status = (await one("select public.kill_switch_status() as r")).r;
      expect(status.active).toHaveLength(0);
      expect(status.history[0]).toMatchObject({
        scope: "agent",
        releaseReason: "Vérifié, reprise",
      });
      await refused("select public.kill_switch_release($1, 'x y z')", [activated.id], /déjà levé/);
      await reset();
      await asWorker();
      expect((await one("select public.job_claim('w1', array['orchestrate']) as r")).r?.id).toBe(
        job,
      );
    });
  });

  it("P67 — arrêt d'une direction puis de tout le système ; tâches en cours remises en file", async () => {
    await inRollback(db.client, async () => {
      const { boss, department, agent, other } = await world();
      const otherDepartment = await insertDepartment(db.client);
      const outsider = await insertAgent(db.client, otherDepartment);
      await as(boss);
      await one("select public.kill_switch_activate('department', $1, 'Audit en cours') as r", [
        department,
      ]);
      expect((await check(agent)).scope).toBe("department");
      expect((await check(other)).allowed).toBe(false);
      expect((await check(outsider)).allowed).toBe(true);

      // Tâche en cours : remise en file, retenue ; la maintenance continue en cas d'arrêt système.
      await reset();
      const running = (
        await one(
          `insert into public.jobs (kind, title, priority, max_attempts, agent_id, status, locked_by, started_at,
             heartbeat_at, attempts)
           values ('orchestrate', 'En cours', 1, 3, $1, 'running', 'w1', now(), now(), 1) returning id`,
          [outsider],
        )
      ).id as string;
      const maintenance = await queuedJob(null, "budget_check");
      await as(boss);
      const system = (
        await one("select public.kill_switch_activate('system', null, 'Incident') as r")
      ).r;
      expect(system.requeuedJobs).toBeGreaterThanOrEqual(1);
      expect((await check(outsider)).scope).toBe("system");
      const job = await one("select status, locked_by, attempts from public.jobs where id = $1", [
        running,
      ]);
      expect(job).toMatchObject({ status: "queued", locked_by: null, attempts: 0 });
      await reset();
      await asWorker();
      const claim = (await one("select public.job_claim('w1') as r")).r;
      expect(claim?.id).toBe(maintenance);
      expect((await one("select public.job_claim('w1', array['orchestrate']) as r")).r).toBeNull();
    });
  });

  it("P67 — droits, motif obligatoire et immuabilité", async () => {
    await inRollback(db.client, async () => {
      const { boss, observer, agent } = await world();
      await as(observer);
      await refused(
        "select public.kill_switch_activate('system', null, 'Test')",
        [],
        /Droit insuffisant/,
      );
      await as(boss);
      await refused("select public.kill_switch_activate('agent', $1, '  ')", [agent], /motif/);
      await refused(
        "select public.kill_switch_activate('galaxie', null, 'Test')",
        [],
        /Portée invalide/,
      );
      await refused(
        "select public.kill_switch_activate('agent', gen_random_uuid(), 'Test')",
        [],
        /Agent introuvable/,
      );
      const id = (
        await one("select public.kill_switch_activate('agent', $1, 'Motif') as r", [agent])
      ).r.id;
      await reset();
      await refused(
        "update public.kill_switches set reason = 'Autre' where id = $1",
        [id],
        /levé|permission denied/,
      );
      await refused(
        "delete from public.kill_switches where id = $1",
        [id],
        /ne se supprime pas|permission denied/,
      );
      await as(observer);
      await refused("select public.kill_switch_status()", [], /Droit insuffisant/);
      await reset();
      // Un administrateur consulte l'état sans pouvoir le modifier.
      const admin = await insertUser(db.client, "administrator");
      await as(admin);
      expect((await one("select public.kill_switch_status() as r")).r.active).toHaveLength(1);
      await refused("select public.kill_switch_release($1, 'Test')", [id], /Droit insuffisant/);
      await reset();
    });
  });

  // ---------------------------------------------------------------- P68
  it("P68 — appels par heure : dépassement refusé, consigné une fois, notifié", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      await one("select public.quota_save($1, '{\"callsPerHour\":2}'::jsonb) as r", [agent]);
      await reset();
      await usage(agent);
      await usage(agent);
      await as(boss);
      const denied = await check(agent);
      expect(denied).toMatchObject({
        allowed: false,
        code: "quota_calls_per_hour",
        limit: 2,
        current: 2,
      });
      await check(agent); // anti-inondation : pas de seconde ligne
      const events = await rows(
        "select code from public.safeguard_events where kind = 'quota' and agent_id = $1",
        [agent],
      );
      expect(events).toHaveLength(1);
      const note = await rows(
        "select title from public.notifications where user_id = $1 and title like 'Dépassement%'",
        [boss],
      );
      expect(note.length).toBeGreaterThanOrEqual(1);
      const log = await rows(
        "select outcome from public.activity_logs where action = 'quota.exceeded' and actor_agent_id = $1",
        [agent],
      );
      expect(log[0]?.outcome).toBe("denied");
      await reset();
    });
  });

  it("P68 — budget quotidien et outils par heure", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      await one(
        'select public.quota_save($1, \'{"dailyBudgetUsd":1.5,"toolCallsPerHour":1}\'::jsonb) as r',
        [agent],
      );
      await reset();
      await usage(agent, 1.0);
      await as(boss);
      expect((await check(agent)).allowed).toBe(true);
      await reset();
      await usage(agent, 0.6);
      await as(boss);
      expect(await check(agent)).toMatchObject({ allowed: false, code: "quota_daily_budget" });

      // Outil : la première exécution passe, la seconde dépasse la limite horaire.
      const begin = () =>
        one(
          "select public.tool_begin($1, null, null, 'search_knowledge', 'knowledge.search', 'read', 'real', '{}'::jsonb) as r",
          [agent],
        );
      const first = (await begin()).r;
      expect(first.allowed).toBe(true);
      const second = (await begin()).r;
      expect(second.allowed).toBe(false);
      expect(second.reason).toContain("Quota atteint");
      await reset();
    });
  });

  it("P68 — missions actives simultanées : refusées en base, tentative consignée", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      await one("select public.quota_save($1, '{\"activeMissions\":1}'::jsonb) as r", [agent]);
      await reset();
      const mission = async (status: string) =>
        (
          await one(
            "insert into public.missions (title, description, created_by_user_id, status) values ('M', 'D', $1, $2) returning id",
            [boss, status],
          )
        ).id as string;
      const first = await mission("in_progress");
      await db.client.query(
        "insert into public.mission_assignments (mission_id, agent_id, role) values ($1, $2, 'lead')",
        [first, agent],
      );
      // Une seconde mission active pour le même agent dépasse la limite.
      const second = await mission("in_progress");
      await refused(
        "insert into public.mission_assignments (mission_id, agent_id, role) values ($1, $2, 'lead')",
        [second, agent],
        /Quota atteint/,
      );
      // Une mission en brouillon s'assigne, mais ne peut pas devenir active.
      const draft = await mission("draft");
      await db.client.query(
        "insert into public.mission_assignments (mission_id, agent_id, role) values ($1, $2, 'lead')",
        [draft, agent],
      );
      await refused(
        "update public.missions set status = 'pending' where id = $1",
        [draft],
        /Quota atteint/,
      );
      // Terminer la première libère la place.
      await db.client.query(
        "update public.missions set status = 'completed', completed_at = now(), progress = 100 where id = $1",
        [first],
      );
      await db.client.query("update public.missions set status = 'pending' where id = $1", [draft]);
      // La tentative refusée est consignée par l'appelant.
      await as(boss);
      await one("select public.quota_violation_report($1, 'active_missions', 1, 1, $2) as r", [
        agent,
        second,
      ]);
      const ev = await rows(
        "select code, limit_value from public.safeguard_events where agent_id = $1",
        [agent],
      );
      expect(ev[0]).toMatchObject({ code: "active_missions" });
      await reset();
    });
  });

  it("P68 — réglages, aperçu et droits", async () => {
    await inRollback(db.client, async () => {
      const { boss, observer, agent } = await world();
      await as(observer);
      await refused(
        "select public.quota_save(null, '{\"callsPerHour\":5}'::jsonb)",
        [],
        /Droit insuffisant/,
      );
      await refused("select public.quota_overview()", [], /Droit insuffisant/);
      await as(boss);
      await refused(
        "select public.quota_save($1, '{\"callsPerHour\":0}'::jsonb)",
        [agent],
        /check|violates/,
      );
      const overview = (await one("select public.quota_overview() as r")).r;
      expect(overview.defaults).toMatchObject({ callsPerHour: 200, activeMissions: 8 });
      const row = overview.agents.find((a: any) => a.agentId === agent);
      expect(row.limits.callsPerHour).toBe(200);
      expect(row.usage).toMatchObject({ callsLastHour: 0, activeMissions: 0 });
      // Surcharge puis effacement : retour à la valeur par défaut.
      await one("select public.quota_save($1, '{\"callsPerHour\":7}'::jsonb) as r", [agent]);
      expect(
        (await one("select public.quota_overview() as r")).r.agents.find(
          (a: any) => a.agentId === agent,
        ).limits.callsPerHour,
      ).toBe(7);
      await one("select public.quota_save($1, '{\"callsPerHour\":null}'::jsonb) as r", [agent]);
      expect(
        (await one("select public.quota_overview() as r")).r.agents.find(
          (a: any) => a.agentId === agent,
        ).limits.callsPerHour,
      ).toBe(200);
      await reset();
    });
  });

  // ---------------------------------------------------------------- P69
  it("P69 — règles, consignation des sorties bloquées, liste filtrable, ajout seul", async () => {
    await inRollback(db.client, async () => {
      const { boss, observer, agent } = await world();
      await as(observer);
      await refused(
        "select public.output_rule_save('secret_leak', 'warn', '{}')",
        [],
        /Droit insuffisant/,
      );
      await as(boss);
      await one("select public.output_rule_save('secret_leak', 'warn', '{}'::jsonb) as r");
      const saved = (await one("select public.output_rules_get() as r")).r;
      expect(saved).toEqual([{ rule: "secret_leak", mode: "warn", params: {} }]);
      await refused(
        "select public.output_rule_save('secret_leak', 'bof', '{}')",
        [],
        /Mode invalide/,
      );

      await one(
        `select public.output_validation_record($1, null, 'tool_input', 'send_notification', 'block',
           '[{"rule":"secret_leak","severity":"block","message":"Une clé secrète semble présente."}]'::jsonb,
           'Voici la clé [secret masqué]') as r`,
        [agent],
      );
      await one(
        `select public.output_validation_record($1, null, 'message', 'message', 'warn',
           '[{"rule":"placeholder","severity":"warn","message":"Texte provisoire."}]'::jsonb, null) as r`,
        [agent],
      );
      await refused(
        "select public.output_validation_record($1, null, 'message', 'x', 'pass', '[]'::jsonb)",
        [agent],
        /Constat invalide/,
      );
      const list = (await one("select public.output_validations_list(50, 0, null, null) as r")).r;
      expect(list.total).toBe(2);
      expect(list.blocked24h).toBe(1);
      expect(list.items[0].agentName).toBeTruthy();
      const blocks = (
        await one("select public.output_validations_list(50, 0, 'block', $1) as r", [agent])
      ).r;
      expect(blocks.items).toHaveLength(1);
      expect(blocks.items[0].excerpt).toBe("Voici la clé [secret masqué]");

      const notes = await rows(
        "select title from public.notifications where user_id = $1 and title like 'Sortie d''agent%'",
        [boss],
      );
      expect(notes).toHaveLength(1);
      const audit = await rows(
        "select action, outcome from public.activity_logs where action like 'output.%' order by id",
      );
      expect(audit.map((a) => a.action)).toEqual(
        expect.arrayContaining(["output.rule_changed", "output.blocked", "output.flagged"]),
      );
      await reset();
      await refused(
        "update public.output_validations set verdict = 'warn'",
        [],
        /ajout seul|permission denied/,
      );
    });
  });

  // ---------------------------------------------------------------- P66 / P65
  it("P66 — événements de sécurité : réservés au serveur, actions bornées, visibles dans l'audit", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      await refused(
        "select public.security_event_record('secrets.updated', 'success', $1, '{}')",
        [boss],
        /permission denied|Réservé/,
      );
      await reset();
      await asWorker();
      await db.client.query(
        "select public.security_event_record('secrets.updated', 'success', $1, '{\"name\":\"api_key\"}'::jsonb)",
        [boss],
      );
      await db.client.query(
        "select public.security_event_record('security.abuse_blocked', 'denied', null, '{\"scope\":\"ip\"}'::jsonb)",
      );
      await refused(
        "select public.security_event_record('users.deleted', 'success', null, '{}')",
        [],
        /inconnue/,
      );
      await reset();
      await as(boss);
      await one("select public.kill_switch_activate('agent', $1, 'Test audit') as r", [agent]);
      const audit = (
        await one(
          "select public.audit_events(null, null, null, null, null, null, null, null, null, null, null, 100, 0) as r",
        )
      ).r;
      const actions = audit.items.map((i: any) => i.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          "secrets.updated",
          "security.abuse_blocked",
          "killswitch.activated",
        ]),
      );
      await reset();
    });
  });
});
