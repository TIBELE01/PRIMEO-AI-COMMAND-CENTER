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

describe.skipIf(!TEST_DATABASE_URL)("P61–P65 — garanties de la base", () => {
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

  async function world(priority = "normal") {
    const boss = await insertUser(db.client, "executive");
    const department = await insertDepartment(db.client);
    const agent = await insertAgent(db.client, department, "director");
    const mission = (
      await one(
        "insert into public.missions (title, description, created_by_user_id, status, priority) values ('Lancer l''offre', 'Préparer', $1, 'in_progress', $2) returning id",
        [boss, priority],
      )
    ).id as string;
    return { boss, agent, mission };
  }
  /** Demande de validation d'une action d'outil, comme le fait le moteur. */
  const request = async (agent: string, mission: string | null, level = 2) =>
    (
      await one(
        `select public.agent_request_approval($1, 'Créer une tâche', 'Créer la tâche X', null,
           '{"tool":"create_task","input":{"title":"X"}}'::jsonb, $2::smallint, $3, 'tasks.create',
           'Simulation réussie : tâche créée sans effet de bord.', 'approve', 'simulation') as id`,
        [agent, level, mission],
      )
    ).id as string;

  // ---------------------------------------------------------------- P61
  it("P61 — les trois niveaux sont décrits en base et immuables", async () => {
    const levels = await rows(
      "select level, slug, requires_approval, requires_justification, requires_human from public.permission_levels order by level",
    );
    expect(levels.map((l) => l.slug)).toEqual(["autonomous", "pdg_validation", "human_decision"]);
    expect(levels.map((l) => l.requires_approval)).toEqual([false, true, true]);
    expect(levels.map((l) => l.requires_justification)).toEqual([false, false, true]);
    await inRollback(db.client, async () => {
      await refused(
        "update public.permission_levels set label = 'x' where level = 1",
        [],
        /ajout seul/,
      );
    });
  });

  it("P61 — niveau 3 : décision humaine motivée obligatoire, sinon rien ne s'exécute", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world();
      await as(boss);
      const id = await request(agent, mission, 3);
      await refused(
        "select public.approval_decide($1, 'approved', null)",
        [id],
        /motivée est obligatoire/,
      );
      // Même un contournement direct de la fonction est arrêté par la contrainte de la table.
      await refused(
        "update public.approval_requests set status = 'approved', decided_by_user_id = $2, decided_at = now() where id = $1",
        [id, boss],
        /décision humaine motivée|permission denied/,
      );
      const result = (
        await one(
          "select public.approval_decide($1, 'approved', 'Validé : budget disponible.') as r",
          [id],
        )
      ).r;
      expect(result.status).toBe("approved");
      expect(result.executionQueued).toBe(true);
    });
  });

  // ---------------------------------------------------------------- P62 / P63
  it("P62/P63 — urgence calculée, notification et journal à la création", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world("critical");
      await as(boss);
      const id = await request(agent, mission, 2);
      const normal = await request(agent, null, 2);
      const level3 = await request(agent, null, 3);
      const req = await rows(
        "select id, urgency, recommended_decision, recommendation_source from public.approval_requests",
      );
      expect(req.find((r) => r.id === id)?.urgency).toBe("critical");
      expect(req.find((r) => r.id === normal)?.urgency).toBe("normal");
      expect(req.find((r) => r.id === level3)?.urgency).toBe("high");
      expect(req.find((r) => r.id === id)?.recommendation_source).toBe("simulation");
      await reset();
      const notifications = await rows(
        "select entity_id from public.notifications where user_id = $1 and type = 'approval_required'",
        [boss],
      );
      expect(notifications.map((n) => n.entity_id)).toContain(id);
      const log = await rows(
        "select authorization_level, outcome from public.activity_logs where action = 'approval.requested' and approval_request_id = $1",
        [id],
      );
      expect(log).toHaveLength(1);
      expect(log[0]!.outcome).toBe("pending_approval");
    });
  });

  it("P63 — approuver met l'exécution en file ; le moteur la réclame, l'exécute, le retour est tracé", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world();
      await as(boss);
      const id = await request(agent, mission);
      // Refusée tant qu'elle n'est pas approuvée.
      await reset();
      await asWorker();
      await refused("select public.approval_execution_claim($1)", [id], /pas approuvée/);
      await reset();

      await as(boss);
      await db.client.query("select public.approval_decide($1, 'approved', 'Ok')", [id]);
      await reset();
      const job = await one(
        "select kind, payload, status from public.jobs where kind = 'approval_execute'",
      );
      expect(job.payload.approvalId).toBe(id);

      // Un utilisateur ne peut pas se faire passer pour le moteur.
      await as(boss);
      await refused(
        "select public.approval_execution_claim($1)",
        [id],
        /permission denied|Réservé/,
      );
      await reset();

      await asWorker();
      const claim = (await one("select public.approval_execution_claim($1) as c", [id])).c;
      expect(claim.tool).toBe("create_task");
      expect(claim.input).toEqual({ title: "X" });
      expect(claim.capability).toBe("tasks.create");
      await db.client.query(
        "select public.approval_execution_finish($1, true, 'Tâche créée', '{\"id\":\"m1\"}')",
        [id],
      );
      // Idempotent : une seconde exécution est neutralisée.
      expect(
        (await one("select public.approval_execution_claim($1) as c", [id])).c.alreadyExecuted,
      ).toBe(true);
      await reset();

      const approval = await one(
        "select status, executed_at, execution_result from public.approval_requests where id = $1",
        [id],
      );
      expect(approval.status).toBe("executed");
      expect(approval.executed_at).not.toBeNull();
      expect(approval.execution_result.summary).toBe("Tâche créée");

      const trace = await rows(
        "select action, outcome from public.activity_logs where approval_request_id = $1 order by id",
        [id],
      );
      expect(trace.map((t) => t.action)).toEqual([
        "approval.requested",
        "approval.decided",
        "approval.executed",
      ]);
      const events = await rows(
        "select event_type from public.mission_events where mission_id = $1 order by id",
        [mission],
      );
      expect(events.map((e) => e.event_type)).toEqual(
        expect.arrayContaining(["approval_decided", "approval_executed"]),
      );

      // Le retour parvient à l'agent.
      await as(boss);
      const feedback = (
        await one("select public.agent_decision_feedback($1, $2) as f", [agent, mission])
      ).f;
      expect(feedback[0].status).toBe("executed");
      expect(feedback[0].executionSummary).toBe("Tâche créée");
    });
  });

  it("P63 — un refus n'exécute rien et exige un motif ; l'échec d'exécution est tracé", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world();
      await as(boss);
      const refusedId = await request(agent, mission);
      await refused("select public.approval_decide($1, 'rejected', null)", [refusedId], /motif/);
      const r = (
        await one("select public.approval_decide($1, 'rejected', 'Trop cher') as r", [refusedId])
      ).r;
      expect(r.executionQueued).toBe(false);
      expect(await rows("select 1 from public.jobs where kind = 'approval_execute'")).toHaveLength(
        0,
      );

      const failing = await request(agent, mission);
      await db.client.query("select public.approval_decide($1, 'approved', 'Ok')", [failing]);
      await reset();
      await asWorker();
      await db.client.query(
        "select public.approval_execution_finish($1, false, 'Service indisponible')",
        [failing],
      );
      await reset();
      const after = await one(
        "select status, execution_error from public.approval_requests where id = $1",
        [failing],
      );
      expect(after.status).toBe("approved");
      expect(after.execution_error).toBe("Service indisponible");
      const log = await one(
        "select outcome from public.activity_logs where action = 'approval.execution_failed' and approval_request_id = $1",
        [failing],
      );
      expect(log.outcome).toBe("failed");
    });
  });

  // ---------------------------------------------------------------- P64
  it("P64 — double validation : deux personnes distinctes, un refus vaut veto", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world();
      const second = await insertUser(db.client, "executive");
      await as(boss);
      await db.client.query(
        "select public.approval_policy_save('tasks.create', 2::smallint, null, 'Double validation')",
      );
      const id = await request(agent, mission);
      expect(
        (await one("select required_approvals from public.approval_requests where id = $1", [id]))
          .required_approvals,
      ).toBe(2);

      const first = (
        await one("select public.approval_decide($1, 'approved', 'Premier accord') as r", [id])
      ).r;
      expect(first).toMatchObject({ status: "pending", approvals: 1, required: 2, remaining: 1 });
      await refused(
        "select public.approval_decide($1, 'approved', 'Encore moi')",
        [id],
        /déjà donné votre avis/,
      );
      expect(
        (await one("select status from public.approval_requests where id = $1", [id])).status,
      ).toBe("pending");
      expect(await rows("select 1 from public.jobs where kind = 'approval_execute'")).toHaveLength(
        0,
      );
      await reset();

      // La seconde personne est alertée.
      expect(
        (
          await rows(
            "select 1 from public.notifications where user_id = $1 and title like 'Seconde validation%'",
            [second],
          )
        ).length,
      ).toBe(1);
      await as(second);
      const done = (
        await one("select public.approval_decide($1, 'approved', 'Second accord') as r", [id])
      ).r;
      expect(done).toMatchObject({ status: "approved", approvals: 2, executionQueued: true });
      await reset();
      expect(
        await rows("select user_id from public.approval_decisions where approval_id = $1", [id]),
      ).toHaveLength(2);

      // Veto : un seul refus clôt la demande.
      await as(boss);
      const other = await request(agent, null);
      await db.client.query("select public.approval_decide($1, 'approved', 'Accord')", [other]);
      await reset();
      await as(second);
      expect(
        (await one("select public.approval_decide($1, 'rejected', 'Non') as r", [other])).r.status,
      ).toBe("rejected");
    });
  });

  it("P64 — approbateur désigné : lui seul tranche ; règles validées à l'enregistrement", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world();
      const designated = await insertUser(db.client, "executive");
      const observer = await insertUser(db.client, "observer");
      await as(boss);
      await refused(
        "select public.approval_policy_save('tasks.create', 1::smallint, $1, null)",
        [observer],
        /autorisé à trancher/,
      );
      await refused(
        "select public.approval_policy_save('tasks.create', 3::smallint, null, null)",
        [],
        /impossible d'exiger 3/,
      );
      await refused(
        "select public.approval_policy_save('inconnue.capacite', 1::smallint, null, null)",
        [],
        /introuvable/,
      );
      await db.client.query(
        "select public.approval_policy_save('tasks.create', 1::smallint, $1, 'Validation par la direction financière')",
        [designated],
      );
      const id = await request(agent, mission);
      await reset();
      // Seul le désigné reçoit l'alerte.
      expect(
        (
          await rows("select 1 from public.notifications where user_id = $1 and entity_id = $2", [
            boss,
            id,
          ])
        ).length,
      ).toBe(0);
      expect(
        (
          await rows("select 1 from public.notifications where user_id = $1 and entity_id = $2", [
            designated,
            id,
          ])
        ).length,
      ).toBe(1);
      await as(boss);
      await refused(
        "select public.approval_decide($1, 'approved', 'Ok')",
        [id],
        /réservée à la personne désignée/,
      );
      await reset();
      await as(designated);
      expect(
        (await one("select public.approval_decide($1, 'approved', 'Ok') as r", [id])).r.status,
      ).toBe("approved");
      await reset();
      // La règle est figée à la création : la modifier ensuite ne change pas les demandes existantes.
      await as(boss);
      await db.client.query("select public.approval_policy_delete('tasks.create')");
      expect(
        (await one("select designated_user_id from public.approval_requests where id = $1", [id]))
          .designated_user_id,
      ).toBe(designated);
      await reset();
      const policyLog = await rows(
        "select 1 from public.activity_logs where action = 'approval.policy_changed'",
      );
      expect(policyLog.length).toBe(2);
    });
  });

  it("P64 — le contenu et les règles d'une demande ne sont pas modifiables", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      const id = await request(agent, null);
      await db.client.query("select public.approval_decide($1, 'approved', 'Ok')", [id]);
      await reset();
      await refused(
        "update public.approval_requests set required_approvals = 2 where id = $1",
        [id],
        /ne peut pas être modifié/,
      );
      await refused(
        "update public.approval_requests set urgency = 'low' where id = $1",
        [id],
        /ne peut pas être modifié/,
      );
      await refused("update public.approval_decisions set decision = 'approved'", [], /ajout seul/);
    });
  });

  // ---------------------------------------------------------------- P65
  it("P65 — audit : filtres stricts, justification, droits de lecture et d'export", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent, mission } = await world();
      const admin = await insertUser(db.client, "administrator");
      const observer = await insertUser(db.client, "observer");
      await as(boss);
      const a = await request(agent, mission);
      const b = await request(agent, null);
      await db.client.query("select public.approval_decide($1, 'approved', 'Budget disponible')", [
        a,
      ]);
      await db.client.query("select public.approval_decide($1, 'rejected', 'Hors périmètre')", [b]);
      const all = (await one("select public.audit_events() as r")).r;
      expect(all.total).toBeGreaterThanOrEqual(4);
      // Du plus récent au plus ancien.
      const times = all.items.map((i: any) => new Date(i.occurred_at).getTime());
      expect([...times].sort((x, y) => y - x)).toEqual(times);

      const refusedOnly = (await one("select public.audit_events(p_decision => 'refused') as r")).r;
      expect(refusedOnly.items).toHaveLength(1);
      expect(refusedOnly.items[0]).toMatchObject({
        action: "approval.decided",
        decision: "refused",
        justification: "Hors périmètre",
        approval_reference: expect.stringMatching(/^V-/),
        level: 2,
      });
      const validated = (
        await one(
          "select public.audit_events(p_decision => 'validated', p_approval_id => $1) as r",
          [a],
        )
      ).r;
      expect(validated.items[0].justification).toBe("Budget disponible");
      const byAgent = (
        await one(
          "select public.audit_events(p_agent_id => $1, p_action => 'approval.requested') as r",
          [agent],
        )
      ).r;
      expect(byAgent.total).toBe(2);
      const byLevel = (await one("select public.audit_events(p_level => 3) as r")).r;
      expect(byLevel.total).toBe(0);
      const search = (await one("select public.audit_events(p_search => 'Budget') as r")).r;
      expect(search.total).toBe(1);
      const page = (await one("select public.audit_events(p_limit => 1, p_offset => 1) as r")).r;
      expect(page.items).toHaveLength(1);
      expect(page.total).toBe(all.total);
      await refused("select public.audit_events(p_limit => 1000)", [], /Pagination invalide/);
      await reset();

      // Lecture : administrateur oui (audit.read), observateur non. Export : audit.export.
      await as(observer);
      await refused("select public.audit_events()", [], /Droit insuffisant/);
      await reset();
      await as(admin);
      expect((await one("select public.audit_events() as r")).r.total).toBeGreaterThan(0);
      await refused("select public.approval_decide($1, 'approved', 'x')", [a], /Droit insuffisant/);
      const sha = "a".repeat(64);
      await db.client.query(
        "select public.audit_record_export('csv', '{\"decision\":\"refused\"}', 1, $1, false)",
        [sha],
      );
      await refused(
        "select public.audit_record_export('csv', '{}', 1, 'pas-un-hash', false)",
        [],
        /Export invalide/,
      );
      await reset();
      await as(observer);
      await refused(
        "select public.audit_record_export('csv', '{}', 1, $1, false)",
        [sha],
        /Droit insuffisant/,
      );
      await reset();

      // L'export lui-même est tracé dans le journal.
      const exported = await one(
        "select details, actor_user_id from public.activity_logs where action = 'audit.exported'",
      );
      expect(exported.actor_user_id).toBe(admin);
      expect(exported.details).toMatchObject({ format: "csv", rows: 1, sha256: sha });
    });
  });

  it("P65 — le journal est immuable et sa chaîne d'empreintes se vérifie", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      await request(agent, null);
      const ok = (await one("select public.audit_verify_chain() as r")).r;
      expect(ok.intact).toBe(true);
      expect(ok.checked).toBeGreaterThan(0);
      expect(ok.headHash).toMatch(/^[0-9a-f]{64}$/);
      await reset();
      await refused(
        "update public.activity_logs set outcome = 'success'",
        [],
        /ajout seul|permission/,
      );
      await refused("delete from public.activity_logs", [], /ajout seul|permission/);
      await refused("truncate public.activity_logs", [], /ajout seul|permission/);
    });
  });

  it("P65 — les écritures d'outils (réelles) et leurs refus figurent à l'audit, pas les lectures ni les simulations", async () => {
    await inRollback(db.client, async () => {
      const { boss, agent } = await world();
      await as(boss);
      await db.client.query(
        "select public.tool_begin($1, null, null, 'create_task', 'tasks.create', 'write', 'real', '{}'::jsonb)",
        [agent],
      );
      await db.client.query(
        "select public.tool_begin($1, null, null, 'create_task', 'tasks.create', 'write', 'dry_run', '{}'::jsonb)",
        [agent],
      );
      await db.client.query(
        "select public.tool_begin($1, null, null, 'database_query', 'database.query', 'read', 'real', '{}'::jsonb)",
        [agent],
      );
      const tools = (await one("select public.audit_events(p_action => 'tool') as r")).r;
      expect(tools.total).toBe(1);
      expect(tools.items[0]).toMatchObject({
        source: "tool",
        action: "tool.create_task",
      });
    });
  });
});
