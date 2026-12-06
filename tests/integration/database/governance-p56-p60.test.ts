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

/** Vecteur de 384 dimensions dont seule la composante `hot` est non nulle. */
const vec = (hot: number) =>
  `[${Array.from({ length: 384 }, (_, i) => (i === hot ? 1 : 0)).join(",")}]`;

describe.skipIf(!TEST_DATABASE_URL)("P56–P60 — garanties de la base", () => {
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
    const department = await insertDepartment(db.client);
    const lead = await insertAgent(db.client, department, "director");
    const worker = await insertAgent(db.client, department);
    const outsider = await insertAgent(db.client, department);
    const mission = (
      await one(
        "insert into public.missions (title, description, created_by_user_id, status) values ('Lancer l''offre', 'Préparer le lancement', $1, 'in_progress') returning id",
        [boss],
      )
    ).id as string;
    await db.client.query(
      "insert into public.mission_assignments (mission_id, agent_id, role) values ($1, $2, 'lead'), ($1, $3, 'contributor')",
      [mission, lead, worker],
    );
    return { boss, lead, worker, outsider, mission };
  }
  const begin = (agent: string, tool = "create_task", capability = "tasks.create", mode = "real") =>
    one("select public.tool_begin($1, null, null, $2, $3, 'write', $4, '{\"a\":1}'::jsonb) as r", [
      agent,
      tool,
      capability,
      mode,
    ]).then((row) => row.r as { allowed: boolean; id: number; reason?: string });

  // ---------------------------------------------------------------- P56
  it("P56 — limite de fréquence par agent et capacité ; les simulations ne comptent pas", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead, worker } = await world();
      await as(boss);
      // tasks.create : 5 appels réels par minute.
      for (let i = 0; i < 5; i += 1) expect((await begin(lead)).allowed).toBe(true);
      const sixth = await begin(lead);
      expect(sixth.allowed).toBe(false);
      expect(sixth.reason).toMatch(/Trop d'appels/);
      // Un autre agent n'est pas concerné ; une simulation non plus.
      expect((await begin(worker)).allowed).toBe(true);
      expect((await begin(lead, "create_task", "tasks.create", "dry_run")).allowed).toBe(true);
      const statuses = await rows(
        "select status, count(*)::int as n from public.tool_executions where agent_id = $1 group by status",
        [lead],
      );
      expect(statuses.find((s) => s.status === "rate_limited")?.n).toBe(1);
    });
  });

  it("P56 — interrupteur par capacité ; limites réservées à jobs.manage", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead } = await world();
      const observer = await insertUser(db.client, "observer");
      await as(observer);
      await refused(
        "select public.tool_limit_save('tasks.create', 5, 30, false)",
        [],
        /Droit insuffisant|Permission/,
      );
      await reset();
      await as(boss);
      await db.client.query("select public.tool_limit_save('tasks.create', 5, 30, false)");
      const r = await begin(lead);
      expect(r.allowed).toBe(false);
      expect(r.reason).toMatch(/désactivé/);
      await refused("select public.tool_limit_save('tasks.create', 50, 30, true)", [], /./);
    });
  });

  it("P56 — le journal est infalsifiable : un seul résultat final, aucune suppression", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead } = await world();
      await as(boss);
      const { id } = await begin(lead);
      await db.client.query("select public.tool_finish($1, 'ok', 'Réussi', null, 12)", [id]);
      const row = await one(
        "select status, duration_ms from public.tool_executions where id = $1",
        [id],
      );
      expect(row).toMatchObject({ status: "ok", duration_ms: 12 });
      // Un second résultat est sans effet : la ligne ne change plus.
      await db.client.query("select public.tool_finish($1, 'error', 'Réécrit', null, 1)", [id]);
      expect(
        await one("select status, result_summary from public.tool_executions where id = $1", [id]),
      ).toMatchObject({
        status: "ok",
        result_summary: "Réussi",
      });
      await reset();
      await refused("delete from public.tool_executions where id = $1", [id], /./);
      await refused("update public.tool_executions set status = 'denied' where id = $1", [id], /./);
    });
  });

  it("P56 — les appels refusés avant exécution sont journalisés", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead } = await world();
      await as(boss);
      await db.client.query(
        "select public.tool_log_denied($1, null, null, 'database_query', 'database.query', 'read', '{}'::jsonb, 'denied', 'Hors périmètre')",
        [lead],
      );
      expect(
        await one("select status, error from public.tool_executions where tool = 'database_query'"),
      ).toMatchObject({ status: "denied", error: "Hors périmètre" });
    });
  });

  // ---------------------------------------------------------------- P57
  it("P57 — un blocage devient une demande de validation, bloque la mission, alerte le PDG ; sa réponse débloque", async () => {
    await inRollback(db.client, async () => {
      const { boss, worker, mission } = await world();
      await as(boss);
      const raised = (
        await one(
          `select public.agent_raise_blocker($1, $2, 'ambiguous', 'Cible du lancement floue', 'Deux publics possibles.', 'Visons-nous les PME ou les grands comptes ?', '["PME","Grands comptes"]'::jsonb, true) as r`,
          [worker, mission],
        )
      ).r;
      expect(raised).toMatchObject({ duplicate: false, missionBlocked: true });
      expect(
        (await one("select status from public.missions where id = $1", [mission])).status,
      ).toBe("blocked");
      const approval = await one("select * from public.approval_requests where id = $1", [
        raised.approvalId,
      ]);
      expect(approval.status).toBe("pending");
      expect(approval.proposed_action.type).toBe("escalation");
      expect(
        await rows(
          "select 1 from public.notifications where type = 'approval_required' and user_id = $1",
          [boss],
        ),
      ).toHaveLength(1);

      // Même question : pas de doublon.
      const again = (
        await one(
          `select public.agent_raise_blocker($1, $2, 'ambiguous', 'Cible du lancement floue', 'x', 'Visons-nous les PME ou les grands comptes ?', '[]'::jsonb, true) as r`,
          [worker, mission],
        )
      ).r;
      expect(again.duplicate).toBe(true);

      // Réponse obligatoire.
      await refused(
        "select public.approval_decide($1, 'approved', null)",
        [raised.approvalId],
        /Répondez à la question/,
      );
      const decided = (
        await one("select public.approval_decide($1, 'approved', 'Les PME.') as r", [
          raised.approvalId,
        ])
      ).r;
      expect(decided).toMatchObject({ status: "approved", missionResumed: true });
      expect(
        (await one("select status from public.missions where id = $1", [mission])).status,
      ).toBe("in_progress");
      await refused(
        "select public.approval_decide($1, 'approved', 'encore')",
        [raised.approvalId],
        /déjà été traitée/,
      );

      // La réponse est transmise à l'agent.
      const feedback = (
        await one("select public.agent_decision_feedback($1, $2) as r", [worker, mission])
      ).r;
      expect(feedback[0]).toMatchObject({
        escalation: true,
        comment: "Les PME.",
        status: "approved",
      });
    });
  });

  it("P57 — seul un dirigeant tranche ; refuser exige un motif", async () => {
    await inRollback(db.client, async () => {
      const { boss, worker, mission } = await world();
      const observer = await insertUser(db.client, "observer");
      await as(boss);
      const id = (
        await one(
          `select (public.agent_raise_blocker($1, $2, 'risk', 'Risque', 'Irréversible', 'Confirmer ?', '[]'::jsonb, false) ->> 'approvalId') as id`,
          [worker, mission],
        )
      ).id;
      await reset();
      await as(observer);
      await refused(
        "select public.approval_decide($1, 'approved', 'ok')",
        [id],
        /Droit insuffisant/,
      );
      await reset();
      await as(boss);
      await refused("select public.approval_decide($1, 'rejected', null)", [id], /motif/);
    });
  });

  // ---------------------------------------------------------------- P58
  it("P58 — index vectoriel : classement par similarité, restreint aux agents autorisés", async () => {
    await inRollback(db.client, async () => {
      const { lead, worker } = await world();
      await asWorker();
      const src = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
      await db.client.query(
        `select public.knowledge_replace('mission', $1, 'h1', 'Facturation', array[$3]::uuid[], $4::jsonb),
                public.knowledge_replace('mission', $2, 'h2', 'Recrutement', array[$5]::uuid[], $6::jsonb)`,
        [
          src(1),
          src(2),
          lead,
          JSON.stringify([
            { index: 0, content: "Relancer les factures impayées du trimestre", embedding: vec(3) },
          ]),
          worker,
          JSON.stringify([
            { index: 0, content: "Publier l'offre de poste de comptable", embedding: vec(200) },
          ]),
        ],
      );
      expect((await one("select public.knowledge_prune() as n")).n).toBe(2); // sources sans mission réelle
      await reset();
    });
    await inRollback(db.client, async () => {
      const { boss, lead, worker, mission } = await world();
      await asWorker();
      await db.client.query(
        `select public.knowledge_replace('mission', $1, 'h1', 'Facturation', array[$2]::uuid[], $3::jsonb)`,
        [
          mission,
          lead,
          JSON.stringify([
            { index: 0, content: "Relancer les factures impayées", embedding: vec(3) },
          ]),
        ],
      );
      await db.client.query(
        `select public.knowledge_replace('decision', $1, 'h2', 'Recrutement', '{}'::uuid[], $2::jsonb)`,
        [
          mission,
          JSON.stringify([
            { index: 0, content: "Publier l'offre de comptable", embedding: vec(200) },
          ]),
        ],
      );
      await reset();
      await as(boss);
      const hits = (
        await one("select public.knowledge_search(null, 'factures impayées', $1, 5) as r", [vec(3)])
      ).r;
      expect(hits[0]).toMatchObject({ title: "Facturation", sourceType: "mission" });
      expect(hits[0].score).toBeGreaterThan(hits[1]?.score ?? 0);
      // Le contributeur ne voit pas la source réservée au coordinateur ; la décision (publique) reste visible.
      const asWorkerHits = (
        await one("select public.knowledge_search($1, 'factures impayées', $2, 5) as r", [
          worker,
          vec(3),
        ])
      ).r;
      expect(asWorkerHits.some((h: { title: string }) => h.title === "Facturation")).toBe(false);
      const stats = (await one("select public.knowledge_stats() as r")).r;
      expect(stats).toMatchObject({ sources: 2, chunks: 2 });
    });
  });

  it("P58 — knowledge_pending propose les sources nouvelles puis plus rien une fois indexées", async () => {
    await inRollback(db.client, async () => {
      const { mission } = await world();
      await asWorker();
      const pending = (await one("select public.knowledge_pending(50) as r")).r as Record<
        string,
        unknown
      >[];
      const source = pending.find((p) => p.source_id === mission) as Record<string, any>;
      expect(source).toMatchObject({ source_type: "mission" });
      expect(source.text).toContain("Lancer l'offre");
      await db.client.query(
        "select public.knowledge_replace('mission', $1, $2, 'T', '{}'::uuid[], '[]'::jsonb)",
        [mission, source.source_hash],
      );
      const after = (await one("select public.knowledge_pending(50) as r")).r as Record<
        string,
        unknown
      >[];
      expect(after.some((p) => p.source_id === mission)).toBe(false);
      await reset();
      const observer = await insertUser(db.client, "observer");
      await as(observer);
      await refused("select public.knowledge_pending(5)", [], /./);
    });
  });

  // ---------------------------------------------------------------- P59
  it("P59 — coordinateur et contributeurs : rôles, destinataires, profondeur, journal", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead, worker, outsider, mission } = await world();
      await as(boss);
      const send = (from: string, kind: string, to: string | null, replyTo: number | null = null) =>
        one("select public.agent_mission_exchange($1, $2, $3, $4, 'Objet', 'Contenu', $5) as r", [
          from,
          mission,
          kind,
          to,
          replyTo,
        ]).then((x) => x.r as { id: number });
      const task = await send(lead, "assignment", worker);
      await send(worker, "question", lead, task.id);
      await refused(
        "select public.agent_mission_exchange($1, $2, 'assignment', $3, 'O', 'C')",
        [worker, mission, lead],
        /coordinateur/,
      );
      await refused(
        "select public.agent_mission_exchange($1, $2, 'question', null, 'O', 'C')",
        [worker, mission],
        /toute l'équipe/,
      );
      await refused(
        "select public.agent_mission_exchange($1, $2, 'question', $3, 'O', 'C')",
        [outsider, mission, lead],
        /pas affecté/,
      );
      await refused(
        "select public.agent_mission_exchange($1, $2, 'question', $3, 'O', 'C')",
        [lead, mission, outsider],
        /destinataire/,
      );
      await refused(
        "select public.agent_mission_exchange($1, $2, 'report', $3, 'O', 'C')",
        [lead, mission, worker],
        /compte rendu/,
      );
      await refused(
        "select public.agent_mission_exchange($1, $2, 'question', $3, 'O', $4)",
        [worker, mission, lead, "x".repeat(1600)],
        /trop long/i,
      );
      // Profondeur maximale (4).
      let parent = task.id;
      for (let i = 0; i < 4; i += 1)
        parent = (
          await send(i % 2 === 0 ? worker : lead, "answer", i % 2 === 0 ? lead : worker, parent)
        ).id;
      await refused(
        "select public.agent_mission_exchange($1, $2, 'answer', $3, 'O', 'C', $4)",
        [lead, mission, worker, parent],
        /Profondeur/,
      );
      const view = (await one("select public.mission_coordination($1, null) as r", [mission])).r;
      expect(view.team.map((t: { role: string }) => t.role).sort()).toEqual([
        "contributor",
        "lead",
      ]);
      expect(view.total).toBeGreaterThanOrEqual(6);
      // Journal append-only.
      await reset();
      await refused("delete from public.mission_exchanges", [], /./);
      await refused("update public.mission_exchanges set content = 'x'", [], /./);
    });
  });

  it("P59 — mission non active : coordination fermée", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead, worker, mission } = await world();
      await db.client.query(
        "update public.missions set status = 'completed', progress = 100, completed_at = now() where id = $1",
        [mission],
      );
      await as(boss);
      await refused(
        "select public.agent_mission_exchange($1, $2, 'assignment', $3, 'O', 'C')",
        [lead, mission, worker],
        /pas active/,
      );
    });
  });

  // ---------------------------------------------------------------- P60
  it("P60 — chaque appel est valorisé (table de tarifs) ; un modèle inconnu est signalé, jamais inventé", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead, mission } = await world();
      await as(boss);
      await db.client.query(
        "select public.ai_record_usage($1, $2, 'anthropic', 'claude-sonnet-5-5', 'agent_invocation', 1000000, 100000, 800, true)",
        [lead, mission],
      );
      await db.client.query(
        "select public.ai_record_usage($1, null, 'deepseek', 'modele-inconnu', 'conversation_title', 500, 50, 100, true)",
        [lead],
      );
      await db.client.query(
        "select public.agent_record_usage($1, null, 'deepseek', 'deepseek-flash', 1000000, 1000000, 10, true)",
        [lead],
      );
      const usage = await rows(
        "select model, cost_usd::float as cost, cost_source, operation from public.ai_usage order by id",
      );
      // 1 M entrée × 2 $ + 0,1 M sortie × 10 $ = 3 $
      expect(usage[0]).toMatchObject({
        cost: 3,
        cost_source: "price_table",
        operation: "agent_invocation",
      });
      expect(usage[1]).toMatchObject({ cost: 0, cost_source: "unknown" });
      expect(usage[2]).toMatchObject({ cost: 1.5, cost_source: "price_table" }); // 0,3 + 1,2
    });
  });

  it("P60 — vue budgétaire : totaux, projection, ventilations, droits", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead, mission } = await world();
      const observer = await insertUser(db.client, "observer");
      await as(boss);
      await db.client.query(
        "select public.ai_record_usage($1, $2, 'anthropic', 'claude-sonnet-5-5', 'agent_invocation', 1000000, 100000, 800, true)",
        [lead, mission],
      );
      await db.client.query(
        "select public.ai_record_usage($1, $2, 'anthropic', 'claude-sonnet-5-5', 'agent_invocation', 0, 0, 800, false, 'rate_limit')",
        [lead, mission],
      );
      const overview = (await one("select public.ai_costs_overview(7) as r")).r;
      expect(overview.totals).toMatchObject({ calls: 2, failedCalls: 1, costUsd: 3 });
      expect(overview.byModel[0]).toMatchObject({ model: "claude-sonnet-5-5", priced: true });
      expect(overview.byOperation[0].operation).toBe("agent_invocation");
      expect(overview.topMissions[0].costUsd).toBe(3);
      expect(overview.daily).toHaveLength(7);
      expect(overview.budget).toMatchObject({
        budgetUsd: 20,
        spentUsd: 3,
        exceeded: false,
        warning: false,
      });
      expect(overview.budget.projectedUsd).toBeGreaterThanOrEqual(3);

      // Budget dépassé → alerte visible dans le statut.
      await db.client.query("select public.set_app_setting('ai.monthly_budget_usd', '2'::jsonb)");
      const status = (await one("select public.ai_budget_status() as r")).r;
      expect(status).toMatchObject({ exceeded: true, warning: true, hardStop: false });
      await reset();
      await as(observer);
      await refused("select public.ai_costs_overview(7)", [], /Droit insuffisant/);
    });
  });

  it("P60 — tarifs : modifiables par le PDG seulement, valeurs positives", async () => {
    await inRollback(db.client, async () => {
      const { boss, lead } = await world();
      const observer = await insertUser(db.client, "observer");
      await as(observer);
      await refused(
        "select public.ai_price_save('x', 'm', 1, 1)",
        [],
        /Droit insuffisant|Permission/,
      );
      await reset();
      await as(boss);
      await refused("select public.ai_price_save('x', 'm', -1, 1)", [], /positifs/);
      await db.client.query("select public.ai_price_save('Mistral', 'petit', 0.5, 1.5, 'test')");
      await db.client.query(
        "select public.ai_record_usage($1, null, 'mistral', 'petit', 'agent_invocation', 2000000, 1000000, 5, true)",
        [lead],
      );
      expect(
        (await one("select cost_usd::float as c from public.ai_usage order by id desc limit 1")).c,
      ).toBe(2.5);
    });
  });
});
