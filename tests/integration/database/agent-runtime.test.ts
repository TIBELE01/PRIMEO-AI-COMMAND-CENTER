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

describe.skipIf(!TEST_DATABASE_URL)("Exécution des agents — garanties de la base", () => {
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
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };

  it("le PDG fait travailler un agent : conversation, messages, usage, activité, mission, validation", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      const q = async <T extends Record<string, unknown>>(sql: string, params: unknown[]) =>
        (await db.client.query<T>(sql, params)).rows[0]!;

      const { agent_start_conversation: conversation } = await q<{
        agent_start_conversation: string;
      }>("select public.agent_start_conversation($1, 'Point hebdo') as agent_start_conversation", [
        agent,
      ]);
      await db.client.query(
        "select public.agent_record_message($1, 'user', $2, 'Bonjour', '{}'::jsonb)",
        [conversation, agent],
      );
      await db.client.query(
        "select public.agent_record_message($1, 'agent', $2, 'Bonjour PDG', '{\"model\":\"m\"}'::jsonb)",
        [conversation, agent],
      );
      const messages = await db.client.query(
        "select sender_type from public.messages where conversation_id = $1 order by created_at, id",
        [conversation],
      );
      // Même transaction de test : horodatages identiques, l'ordre n'est pas significatif ici.
      expect(messages.rows.map((r) => r.sender_type).sort()).toEqual(["agent", "user"]);

      await db.client.query(
        "select public.agent_record_usage($1, null, 'deepseek', 'm', 10, 5, 120, true)",
        [agent],
      );
      // Le fournisseur réel est conservé (la migration P60 ne le range plus sous « other »).
      expect((await db.client.query("select provider from public.ai_usage")).rows[0].provider).toBe(
        "deepseek",
      );

      await db.client.query(
        "select public.agent_record_event($1, 'agent.tool_called', 'success', 'tool', null, null, 'database.query', '{\"a\":1}')",
        [agent],
      );
      const events = await db.client.query(
        "select action, actor_type, capability_id is not null as has_cap from public.activity_logs where actor_agent_id = $1",
        [agent],
      );
      expect(events.rows).toEqual([
        { action: "agent.tool_called", actor_type: "agent", has_cap: true },
      ]);

      const { agent_create_mission: mission } = await q<{ agent_create_mission: string }>(
        "select public.agent_create_mission($1, 'Préparer le budget') as agent_create_mission",
        [agent],
      );
      const lead = await db.client.query(
        "select role from public.mission_assignments where mission_id = $1",
        [mission],
      );
      expect(lead.rows[0].role).toBe("lead");

      await db.client.query(
        "select public.agent_request_approval($1, 'Embaucher', 'Un poste', 'Charge', '{\"x\":1}'::jsonb, 2::smallint, $2, 'decisions.propose')",
        [agent, mission],
      );
      expect(
        (await db.client.query("select status from public.approval_requests")).rows[0].status,
      ).toBe("pending");
      await reset();
    });
  });

  it("sans la permission agents.invoke, tout est refusé", async () => {
    await inRollback(db.client, async () => {
      const admin = await insertUser(db.client, "administrator");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(admin);
      await refused("select public.agent_start_conversation($1)", [agent], /Droit insuffisant/);
      await refused(
        "select public.agent_record_event($1, 'agent.invoked', 'success')",
        [agent],
        /Droit insuffisant/,
      );
      await reset();
    });
  });

  it("une action d'agent doit respecter le format agent.*", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      await refused(
        "select public.agent_record_event($1, 'users.delete', 'success')",
        [agent],
        /Action d'agent invalide/,
      );
      await reset();
    });
  });

  it("le comportement fait évoluer la version de configuration ; les modèles du PDG sont gérés sous permission", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const admin = await insertUser(db.client, "administrator");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      await db.client.query(
        `update public.agents set behavior = '{"tone":"direct"}'::jsonb where id = $1`,
        [agent],
      );
      expect(
        (await db.client.query("select config_version from public.agents where id = $1", [agent]))
          .rows[0].config_version,
      ).toBe(2);
      await db.client.query(
        "insert into public.agent_templates (kind, name, content, created_by_user_id) values ('personality', 'Mon style', 'Direct et chaleureux', $1)",
        [boss],
      );
      await reset();
      await as(admin);
      expect((await db.client.query("select 1 from public.agent_templates")).rowCount).toBe(1);
      await refused(
        "insert into public.agent_templates (kind, name, content, created_by_user_id) values ('personality', 'x', 'y', $1)",
        [admin],
        /row-level security/,
      );
      await reset();
    });
  });
});
