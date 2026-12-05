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

describe.skipIf(!TEST_DATABASE_URL)("Agents IA — garanties de la base", () => {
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
  const reset = () => db.client.query("reset role");
  /** Vérifie un refus sans abîmer la transaction du test (point de reprise). */
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };
  const agentInsert = `insert into public.agents (slug, department_id, kind, display_name, title, system_instructions, model_provider, model_name)
       values ($1, $2, 'specialist', 'Nom', 'Fonction', 'Instructions suffisantes', 'anthropic', 'm') returning id`;

  it("le PDG crée, modifie et supprime un brouillon ; l'administrateur et l'observateur ne peuvent pas écrire", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const admin = await insertUser(db.client, "administrator");
      const watcher = await insertUser(db.client, "observer");
      const department = await insertDepartment(db.client);
      for (const person of [admin, watcher]) {
        await as(person);
        await refused(agentInsert, ["refus", department], /row-level security/);
        await reset();
      }
      await as(boss);
      const { rows } = await db.client.query<{ id: string }>(agentInsert, ["cree", department]);
      const id = rows[0]!.id;
      await db.client.query("update public.agents set title = 'Nouvelle fonction' where id = $1", [
        id,
      ]);
      expect(
        (await db.client.query("delete from public.agents where id = $1", [id])).rowCount,
      ).toBe(1);
      await reset();
    });
  });

  it("l'administrateur lit les agents mais l'observateur ne les voit pas", async () => {
    await inRollback(db.client, async () => {
      const admin = await insertUser(db.client, "administrator");
      const watcher = await insertUser(db.client, "observer");
      const department = await insertDepartment(db.client);
      await insertAgent(db.client, department);
      await as(admin);
      expect((await db.client.query("select 1 from public.agents")).rowCount).toBe(1);
      await reset();
      await as(watcher);
      expect((await db.client.query("select 1 from public.agents")).rowCount).toBe(0);
      await reset();
    });
  });

  it("autonomie : niveau 2 par défaut, bornée à 1-3, et son changement incrémente la version", async () => {
    await inRollback(db.client, async () => {
      const department = await insertDepartment(db.client);
      const id = await insertAgent(db.client, department);
      const read = async () =>
        (
          await db.client.query(
            "select autonomy_level, config_version from public.agents where id = $1",
            [id],
          )
        ).rows[0];
      expect(await read()).toMatchObject({ autonomy_level: 2, config_version: 1 });
      await db.client.query("update public.agents set autonomy_level = 1 where id = $1", [id]);
      expect(await read()).toMatchObject({ autonomy_level: 1, config_version: 2 });
      await expect(
        db.client.query("update public.agents set autonomy_level = 4 where id = $1", [id]),
      ).rejects.toThrow();
    });
  });

  it("refuse des tailles excessives et un nom vide", async () => {
    await inRollback(db.client, async () => {
      const department = await insertDepartment(db.client);
      const id = await insertAgent(db.client, department);
      await db.client.query("savepoint s");
      await expect(
        db.client.query("update public.agents set display_name = '  ' where id = $1", [id]),
      ).rejects.toThrow(/agents_display_name_length/);
      await db.client.query("rollback to savepoint s");
      await expect(
        db.client.query("update public.agents set personality = repeat('x', 4001) where id = $1", [
          id,
        ]),
      ).rejects.toThrow(/agents_personality_length/);
    });
  });

  it("hiérarchie : un directeur n'a pas de superviseur, le superviseur est de la même direction", async () => {
    await inRollback(db.client, async () => {
      const a = await insertDepartment(db.client);
      const b = await insertDepartment(db.client);
      const director = await insertAgent(db.client, a, "director");
      const other = await insertAgent(db.client, b, "director");
      const specialist = await insertAgent(db.client, a, "specialist");
      await db.client.query("savepoint s");
      await expect(
        db.client.query("update public.agents set supervisor_agent_id = $1 where id = $2", [
          other,
          specialist,
        ]),
      ).rejects.toThrow(/même direction/);
      await db.client.query("rollback to savepoint s");
      await expect(
        db.client.query("update public.agents set supervisor_agent_id = $1 where id = $2", [
          specialist,
          director,
        ]),
      ).rejects.toThrow(/dépend d'aucun autre agent/);
      await db.client.query("rollback to savepoint s");
      await db.client.query("update public.agents set supervisor_agent_id = $1 where id = $2", [
        director,
        specialist,
      ]);
    });
  });

  it("un agent retiré ne revient pas en arrière ; seul un brouillon ou un retiré se supprime", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const department = await insertDepartment(db.client);
      const id = await insertAgent(db.client, department); // actif
      await as(boss);
      expect(
        (await db.client.query("delete from public.agents where id = $1", [id])).rowCount,
      ).toBe(0);
      await db.client.query("update public.agents set status = 'retired' where id = $1", [id]);
      await db.client.query("savepoint s");
      await expect(
        db.client.query("update public.agents set status = 'active' where id = $1", [id]),
      ).rejects.toThrow(/ne peut pas être réactivé/);
      await db.client.query("rollback to savepoint s");
      expect(
        (await db.client.query("delete from public.agents where id = $1", [id])).rowCount,
      ).toBe(1);
      await reset();
    });
  });

  it("la création est auditée au nom de la personne connectée", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const department = await insertDepartment(db.client);
      await as(boss);
      const { rows } = await db.client.query<{ id: string }>(agentInsert, ["audite", department]);
      await reset();
      const log = await db.client.query(
        "select actor_user_id, action from public.activity_logs where entity_id = $1 order by id desc limit 1",
        [rows[0]!.id],
      );
      expect(log.rows[0]).toMatchObject({ actor_user_id: boss, action: "agents.created" });
    });
  });

  describe("objectifs et outils autorisés", () => {
    it("le PDG gère les objectifs d'un agent ; pas ceux d'un autre propriétaire ; l'administrateur ne le peut pas", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const admin = await insertUser(db.client, "administrator");
        const department = await insertDepartment(db.client);
        const agent = await insertAgent(db.client, department);
        const insert = `insert into public.objectives (agent_id, title, period_start, period_end) values ($1, 'Objectif', '2026-01-01', '2026-03-31')`;
        await as(admin);
        await refused(insert, [agent], /row-level security/);
        await reset();
        await as(boss);
        await db.client.query(insert, [agent]);
        await refused(
          "insert into public.objectives (department_id, title, period_start, period_end) values ($1, 'D', '2026-01-01', '2026-03-31')",
          [department],
          /permission denied|row-level security/,
        );
        await reset();
      });
    });

    it("accorder un outil : au nom de soi seulement, niveau minimal respecté, révocation figée", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const other = await insertUser(db.client, "executive");
        const department = await insertDepartment(db.client);
        const agent = await insertAgent(db.client, department);
        const cap = (
          await db.client.query<{ id: string }>(
            "insert into public.capabilities (slug, name, description, category, default_authorization_level) values ('mail.send','Envoyer','d','mail',2) returning id",
          )
        ).rows[0]!.id;
        const grant = `insert into public.agent_permissions (agent_id, capability_id, authorization_level, granted_by_user_id) values ($1, $2, $3, $4)`;
        await as(boss);
        await db.client.query("savepoint s");
        await expect(db.client.query(grant, [agent, cap, 2, other])).rejects.toThrow(
          /row-level security/,
        );
        await db.client.query("rollback to savepoint s");
        await expect(db.client.query(grant, [agent, cap, 1, boss])).rejects.toThrow(
          /plus permissif/,
        );
        await db.client.query("rollback to savepoint s");
        await db.client.query(grant, [agent, cap, 2, boss]);
        await db.client.query(
          "update public.agent_permissions set revoked_at = now(), revoked_by_user_id = $1 where agent_id = $2",
          [boss, agent],
        );
        await refused(
          "update public.agent_permissions set authorization_level = 3 where agent_id = $1",
          [agent],
          /révoquée/,
        );
        await reset();
      });
    });
  });

  it("indicateurs clés : missions, coût du mois, mémoire, objectifs", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const department = await insertDepartment(db.client);
      const agent = await insertAgent(db.client, department);
      const mission = async (status: string) => {
        const id = (
          await db.client.query<{ id: string }>(
            `insert into public.missions (title, created_by_user_id, status, progress, completed_at)
           values ('M', $1, $2, $3, $4) returning id`,
            [
              boss,
              status,
              status === "completed" ? 100 : 0,
              ["completed", "failed"].includes(status) ? new Date() : null,
            ],
          )
        ).rows[0]!.id;
        await db.client.query(
          "insert into public.mission_assignments (mission_id, agent_id) values ($1, $2)",
          [id, agent],
        );
      };
      await mission("in_progress");
      await mission("blocked");
      await mission("completed");
      await mission("failed");
      await db.client.query(
        "insert into public.ai_usage (agent_id, provider, model, cost_usd, succeeded) values ($1, 'anthropic', 'm', 1.25, true)",
        [agent],
      );
      await db.client.query(
        "insert into public.agent_memories (agent_id, scope, content) values ($1, 'long_term', 'x')",
        [agent],
      );
      await db.client.query(
        "insert into public.objectives (agent_id, title, status, period_start, period_end) values ($1,'O','active','2026-01-01','2026-12-31')",
        [agent],
      );
      await as(boss);
      const { rows } = await db.client.query(
        "select * from public.agents_overview() where agent_id = $1",
        [agent],
      );
      await reset();
      expect(rows[0]).toMatchObject({
        active_missions: 2,
        completed_30d: 1,
        failed_30d: 1,
        memory_entries: 1,
        objectives_active: 1,
      });
      expect(Number(rows[0].cost_month_usd)).toBeCloseTo(1.25);
      // Sans la permission, la fonction refuse.
      const watcher = await insertUser(db.client, "observer");
      await as(watcher);
      await refused("select * from public.agents_overview()", [], /Permission requise/);
      await reset();
    });
  });

  describe("mémoire opérationnelle", () => {
    const memory = (agent: string, extra: Record<string, unknown> = {}) =>
      db.client.query<{ id: string }>(
        `insert into public.agent_memories (agent_id, scope, content, kind, covers_from, covers_to, source_count, summarized_into)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [
          agent,
          extra.scope ?? "long_term",
          extra.content ?? "contenu",
          extra.kind ?? "learning",
          extra.from ?? null,
          extra.to ?? null,
          extra.count ?? null,
          extra.into ?? null,
        ],
      );

    it("un résumé exige sa couverture ; une entrée ne se rattache qu'à un résumé du même agent", async () => {
      await inRollback(db.client, async () => {
        const department = await insertDepartment(db.client);
        const a = await insertAgent(db.client, department);
        const b = await insertAgent(db.client, department);
        await db.client.query("savepoint s");
        await expect(memory(a, { kind: "summary" })).rejects.toThrow(
          /agent_memories_summary_shape/,
        );
        await db.client.query("rollback to savepoint s");
        const summary = (
          await memory(a, { kind: "summary", from: new Date(0), to: new Date(), count: 3 })
        ).rows[0]!.id;
        await memory(a, { into: summary });
        await expect(memory(b, { into: summary })).rejects.toThrow(/même agent/);
        await db.client.query("rollback to savepoint s");
        const plain = (await memory(a)).rows[0]!.id;
        await expect(memory(a, { into: plain })).rejects.toThrow(/résumé/);
      });
    });

    it("borne le contenu", async () => {
      await inRollback(db.client, async () => {
        const department = await insertDepartment(db.client);
        const a = await insertAgent(db.client, department);
        await expect(memory(a, { content: "x".repeat(8001) })).rejects.toThrow(
          /agent_memories_content_length/,
        );
      });
    });
  });
});
