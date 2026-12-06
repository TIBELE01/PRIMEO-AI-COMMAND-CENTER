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

describe.skipIf(!TEST_DATABASE_URL)("Orchestration — file, planificateur, surveillance", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await db?.close();
  });

  const asUser = async (userId: string) => {
    await db.client.query("set local role authenticated");
    await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  };
  /** Le worker se connecte avec la clé de service : rôle service_role, aucun utilisateur. */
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
    (await db.client.query(sql, params)).rows as Record<string, unknown>[];
  const one = async (sql: string, params: unknown[] = []) => (await rows(sql, params))[0] ?? {};
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };
  const enqueue = async (kind = "consistency_check", priority = 5) =>
    (
      await one("select public.job_enqueue($1, 'Test', '{}'::jsonb, $2::smallint) as id", [
        kind,
        priority,
      ])
    ).id as string;

  it("seul un dirigeant met en file ; l'observateur ne voit ni ne gère", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      const observer = await insertUser(db.client, "observer");
      await asUser(observer);
      await refused("select public.job_enqueue('consistency_check', 'X')", [], /Droit insuffisant/);
      expect(await rows("select id from public.jobs")).toHaveLength(0);
      await reset();
      await asUser(pdg);
      const id = await enqueue();
      expect(await rows("select status from public.jobs where id = $1", [id])).toEqual([
        { status: "queued" },
      ]);
      expect(
        (await rows("select message from public.job_logs where job_id = $1", [id])).length,
      ).toBe(1);
      await refused("select public.job_enqueue('inconnu', 'X')", [], /Type de traitement inconnu/);
      await refused(
        "select public.job_enqueue('consistency_check', 'X', '{}', 12::smallint)",
        [],
        /Priorité/,
      );
    });
  });

  it("les fonctions du worker sont fermées aux utilisateurs", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      await refused("select public.job_claim('w')", [], /permission denied/);
      await refused("select public.job_complete(gen_random_uuid(), 'w')", [], /permission denied/);
    });
  });

  it("clé d'idempotence : une seule ligne ; priorité puis ancienneté à la prise en charge", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      const a = (
        await one(
          "select public.job_enqueue('consistency_check','A','{}',5::smallint,null,null,null,'k1') as id",
        )
      ).id;
      const again = (
        await one(
          "select public.job_enqueue('consistency_check','A2','{}',5::smallint,null,null,null,'k1') as id",
        )
      ).id;
      expect(again).toBe(a);
      const urgent = await enqueue("consistency_check", 1);
      await reset();
      await asWorker();
      const first = (await one("select public.job_claim('w1') as j")).j as {
        id: string;
        attempts: number;
      };
      expect(first.id).toBe(urgent);
      expect(first.attempts).toBe(1);
      const second = (await one("select public.job_claim('w2') as j")).j as { id: string };
      expect(second.id).toBe(a);
      expect((await one("select public.job_claim('w3') as j")).j).toBeNull();
    });
  });

  it("cycle de vie : heartbeat, journal, succès — un autre worker ne peut pas conclure", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      const id = await enqueue();
      await reset();
      await asWorker();
      await one("select public.job_claim('w1')");
      expect((await one("select public.job_heartbeat($1,'w1') as ok", [id])).ok).toBe(true);
      expect((await one("select public.job_heartbeat($1,'autre') as ok", [id])).ok).toBe(false);
      await one("select public.job_log_add($1,'info','tool','Outil appelé','{\"tool\":\"x\"}')", [
        id,
      ]);
      expect((await one("select public.job_complete($1,'autre') as ok", [id])).ok).toBe(false);
      expect((await one("select public.job_complete($1,'w1','{\"n\":1}') as ok", [id])).ok).toBe(
        true,
      );
      const job = await one(
        "select status, result, locked_by, finished_at from public.jobs where id = $1",
        [id],
      );
      expect(job.status).toBe("succeeded");
      expect(job.result).toEqual({ n: 1 });
      expect(job.locked_by).toBeNull();
      expect(job.finished_at).not.toBeNull();
      await refused("select public.job_log_add($1,'debug','x','y')", [id], /Niveau/);
    });
  });

  it("échec : relance avec délai croissant, puis échec définitif ; relance manuelle", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      await one(
        'select public.job_policy_save(\'consistency_check\', \'{"maxAttempts":2,"backoffSeconds":30,"backoffFactor":3}\')',
      );
      const id = await enqueue();
      await reset();
      await asWorker();
      await one("select public.job_claim('w')");
      expect((await one("select public.job_fail($1,'w','réseau coupé') as s", [id])).s).toBe(
        "queued",
      );
      const retry = await one(
        "select status, run_at > now() + interval '20 seconds' as later, error from public.jobs where id = $1",
        [id],
      );
      expect(retry).toMatchObject({ status: "queued", later: true, error: "réseau coupé" });
      // pas encore prêt : rien à prendre
      expect((await one("select public.job_claim('w') as j")).j).toBeNull();
      await reset();
      await db.client.query("update public.jobs set run_at = now() where id = $1", [id]);
      await asWorker();
      await one("select public.job_claim('w')");
      expect((await one("select public.job_fail($1,'w','encore') as s", [id])).s).toBe("failed");
      expect(
        await one("select status, attempts from public.jobs where id = $1", [id]),
      ).toMatchObject({ status: "failed", attempts: 2 });
      // erreur non relançable : échec immédiat
      await reset();
      await asUser(pdg);
      await one("select public.job_retry($1)", [id]);
      expect(
        await one("select status, attempts from public.jobs where id = $1", [id]),
      ).toMatchObject({ status: "queued", attempts: 0 });
      await reset();
      await asWorker();
      await one("select public.job_claim('w')");
      expect((await one("select public.job_fail($1,'w','invalide', false) as s", [id])).s).toBe(
        "failed",
      );
    });
  });

  it("annulation d'un traitement : le worker perd la main", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      const id = await enqueue();
      await reset();
      await asWorker();
      await one("select public.job_claim('w')");
      await reset();
      await asUser(pdg);
      await one("select public.job_cancel($1)", [id]);
      await refused("select public.job_cancel($1)", [id], /déjà terminé/);
      await reset();
      await asWorker();
      expect((await one("select public.job_heartbeat($1,'w') as ok", [id])).ok).toBe(false);
      expect((await one("select public.job_complete($1,'w') as ok", [id])).ok).toBe(false);
    });
  });

  it("heartbeat perdu ou délai dépassé : le traitement est repris puis relancé", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      const id = await enqueue();
      await reset();
      await asWorker();
      await one("select public.job_claim('w')");
      await reset();
      await db.client.query(
        "update public.jobs set heartbeat_at = now() - interval '10 minutes' where id = $1",
        [id],
      );
      await asWorker();
      const tick = (await one("select public.scheduler_tick() as r")).r as { reaped: number };
      expect(tick.reaped).toBe(1);
      const job = await one("select status, error from public.jobs where id = $1", [id]);
      expect(job.status).toBe("queued");
      expect(String(job.error)).toMatch(/Heartbeat perdu/);
    });
  });

  it("planificateur : une échéance = un traitement, jamais de doublon, prochaine échéance calculée", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      const task = (
        await one(
          `select public.scheduled_task_save(null, '{"name":"Cohérence","kind":"consistency_check","frequency":"interval","intervalMinutes":60}') as id`,
        )
      ).id as string;
      await refused(
        `select public.scheduled_task_save(null, '{"name":"X","kind":"consistency_check","frequency":"interval","intervalMinutes":1}')`,
        [],
        /intervalle/,
      );
      await refused(
        `select public.scheduled_task_save(null, '{"name":"X","kind":"consistency_check","frequency":"weekly"}')`,
        [],
        /jour de la semaine/,
      );
      await reset();
      await db.client.query(
        "update public.scheduled_tasks set next_run_at = now() - interval '1 minute' where id = $1",
        [task],
      );
      await asWorker();
      const first = (await one("select public.scheduler_tick() as r")).r as { enqueued: number };
      expect(first.enqueued).toBe(1);
      const second = (await one("select public.scheduler_tick() as r")).r as { enqueued: number };
      expect(second.enqueued).toBe(0);
      expect(
        await rows("select kind, status from public.jobs where scheduled_task_id = $1", [task]),
      ).toEqual([{ kind: "consistency_check", status: "queued" }]);
      const t = await one(
        "select next_run_at > now() + interval '50 minutes' as ok, last_status from public.scheduled_tasks where id = $1",
        [task],
      );
      expect(t).toMatchObject({ ok: true, last_status: "queued" });
      // le résultat remonte sur la tâche
      await one("select public.job_claim('w')");
      const jid = (await one("select id from public.jobs where scheduled_task_id = $1", [task])).id;
      await one("select public.job_complete($1,'w') ", [jid]);
      expect(
        await one(
          "select last_status, consecutive_failures from public.scheduled_tasks where id = $1",
          [task],
        ),
      ).toMatchObject({ last_status: "succeeded", consecutive_failures: 0 });
      // désactivation : plus d'échéance
      await reset();
      await asUser(pdg);
      await one("select public.scheduled_task_set_enabled($1, false)", [task]);
      expect(
        (await one("select next_run_at from public.scheduled_tasks where id = $1", [task]))
          .next_run_at,
      ).toBeNull();
      const now = (await one("select public.scheduled_task_run_now($1) as id", [task])).id;
      expect(now).toBeTruthy();
      await one("select public.scheduled_task_delete($1)", [task]);
      await refused("select public.scheduled_task_delete($1)", [task], /introuvable/);
    });
  });

  it("le tic crée aussi les occurrences des missions récurrentes", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      const dep = await insertDepartment(db.client);
      const agent = await insertAgent(db.client, dep, "director");
      await asUser(pdg);
      const tpl = (
        await one(`select public.mission_template_save(null, $1::jsonb) as id`, [
          JSON.stringify({
            name: "Hebdo",
            title: "Revue",
            assignments: [{ agentId: agent, role: "lead" }],
          }),
        ])
      ).id;
      const sched = (
        await one(`select public.mission_schedule_save(null, $1::jsonb) as id`, [
          JSON.stringify({ name: "R", templateId: tpl, frequency: "daily", runTime: "08:00" }),
        ])
      ).id;
      await reset();
      await db.client.query(
        "update public.mission_schedules set next_run_at = now() - interval '1 minute' where id = $1",
        [sched],
      );
      await asWorker();
      const r = (await one("select public.scheduler_tick() as r")).r as {
        missionOccurrences: number;
      };
      expect(r.missionOccurrences).toBe(1);
    });
  });

  it("surveillance : état de santé des agents", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      const dep = await insertDepartment(db.client);
      const agent = await insertAgent(db.client, dep, "director");
      await asUser(pdg);
      const id = (
        await one(
          "select public.job_enqueue('orchestrate','Tâche','{}'::jsonb,5::smallint,null,$1) as id",
          [agent],
        )
      ).id;
      const health = async () => {
        const r = (await one("select public.agent_runtime_overview() as r")).r as {
          agentId: string;
          health: string;
          queued: number;
        }[];
        return r.find((x) => x.agentId === agent);
      };
      expect(await health()).toMatchObject({ health: "idle", queued: 1 });
      await reset();
      await asWorker();
      await one("select public.job_claim('w')");
      await reset();
      await asUser(pdg);
      expect(await health()).toMatchObject({ health: "working" });
      await reset();
      await db.client.query(
        "update public.jobs set heartbeat_at = now() - interval '5 minutes' where id = $1",
        [id],
      );
      await asUser(pdg);
      expect(await health()).toMatchObject({ health: "stalled" });
      await reset();
      await asWorker();
      await one("select public.job_fail($1,'w','boom',false)", [id]);
      await reset();
      await asUser(pdg);
      expect(await health()).toMatchObject({ health: "failing" });
    });
  });

  it("indicateurs et contrôle de cohérence", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      const dep = await insertDepartment(db.client);
      await insertAgent(db.client, dep, "director");
      await asUser(pdg);
      const m = (
        await one(
          "select public.mission_create('Sans directeur','D',null,'high', now() + interval '1 day') as id",
        )
      ).id;
      // Incohérence volontaire : mission ouverte sans directeur (impossible par l'API, possible par accident).
      await reset();
      await db.client.query("update public.missions set status = 'in_progress' where id = $1", [m]);
      await asUser(pdg);
      const v = (await one("select public.indicator_evaluate('blocked_missions','gt',0) as r"))
        .r as { value: number; breached: boolean };
      expect(v).toMatchObject({ value: 0, breached: false });
      const lt = (await one("select public.indicator_evaluate('awaiting_validation','lt',1) as r"))
        .r as { breached: boolean };
      expect(lt.breached).toBe(true);
      await refused(
        "select public.indicator_evaluate('nimporte','gt',1)",
        [],
        /Indicateur inconnu/,
      );
      await refused("select public.indicator_evaluate('late_missions','eq',1)", [], /Opérateur/);
      const check = (await one("select public.consistency_check() as r")).r as {
        count: number;
        findings: { code: string }[];
      };
      expect(check.findings.map((f) => f.code)).toEqual(
        expect.arrayContaining(["agent_without_tools", "mission_without_assignee"]),
      );
    });
  });

  it("la clé de service agit pour le dirigeant sur les fonctions d'exécution des agents", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      const dep = await insertDepartment(db.client);
      const agent = await insertAgent(db.client, dep, "director");
      await reset();
      await asWorker();
      const conv = (
        await one("select public.agent_start_conversation($1, 'Traitement de fond') as id", [agent])
      ).id;
      expect(conv).toBeTruthy();
      const author = (
        await one("select created_by_user_id from public.conversations where id = $1", [conv])
      ).created_by_user_id;
      expect(author).toBe(pdg);
      // anonyme : toujours refusé
      await reset();
      await db.client.query("set local role anon");
      await refused(
        "select public.agent_start_conversation($1,'x')",
        [agent],
        /permission denied|Droit insuffisant/,
      );
    });
  });

  it("battement du moteur : réservé au worker, lisible par le dirigeant", async () => {
    await inRollback(db.client, async () => {
      const pdg = await insertUser(db.client, "executive");
      await asUser(pdg);
      await refused("select public.engine_beat('w1')", [], /permission denied/);
      await reset();
      await asWorker();
      await one("select public.engine_beat('w1', '{\"version\":1}')");
      await one("select public.engine_beat('w1')");
      await reset();
      await asUser(pdg);
      expect(await rows("select worker from public.engine_heartbeats")).toEqual([{ worker: "w1" }]);
    });
  });

  it("capacités d'outils ajoutées", async () => {
    const caps = await rows(
      "select slug from public.capabilities where slug in ('notifications.send','reports.generate','http.fetch') order by slug",
    );
    expect(caps.map((c) => c.slug)).toEqual([
      "http.fetch",
      "notifications.send",
      "reports.generate",
    ]);
  });
});
