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

describe.skipIf(!TEST_DATABASE_URL)("Conversations — persistance, recherche, salles", () => {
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
  const one = async (sql: string, params: unknown[] = []) =>
    (await db.client.query(sql, params)).rows[0] as Record<string, unknown>;
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };

  it("titres : le titre choisi par le PDG n'est jamais écrasé par le titre automatique", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      const { id } = await one("select public.agent_start_conversation($1, 'brouillon') as id", [
        agent,
      ]);
      expect(
        (await one("select public.conversation_set_generated_title($1, 'Budget T4') as ok", [id]))
          .ok,
      ).toBe(true);
      expect((await one("select title, title_source from public.conversations")).title).toBe(
        "Budget T4",
      );
      await db.client.query("select public.conversation_update($1, 'Mon titre')", [id]);
      expect(
        (await one("select public.conversation_set_generated_title($1, 'Autre') as ok", [id])).ok,
      ).toBe(false);
      expect(await one("select title, title_source from public.conversations")).toEqual({
        title: "Mon titre",
        title_source: "manual",
      });
      await refused("select public.conversation_update($1, '   ')", [id], /1 à 200/);
      await reset();
    });
  });

  it("archivage réversible, cohérent avec archived_at", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      const { id } = await one("select public.agent_start_conversation($1, 'x') as id", [agent]);
      await db.client.query("select public.conversation_update($1, null, 'archived')", [id]);
      expect(
        await one(
          "select status::text as status, archived_at is not null as has from public.conversations",
        ),
      ).toEqual({ status: "archived", has: true });
      await db.client.query("select public.conversation_update($1, null, 'open')", [id]);
      expect(
        await one(
          "select status::text as status, archived_at is null as nul from public.conversations",
        ),
      ).toEqual({ status: "open", nul: true });
      await refused("select public.conversation_update($1, null, 'deleted')", [id], /invalide/);
      await reset();
    });
  });

  it("messages : pièces jointes, citation, expéditeur humain sans agent, refus d'un agent extérieur", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      const stranger = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      const { id } = await one("select public.agent_start_conversation($1, 'x') as id", [agent]);
      const { mid } = await one(
        `select public.agent_record_message($1, 'user', null, 'Voir la pièce', '{}'::jsonb,
           '[{"fileId":"11111111-1111-4111-8111-111111111111","name":"a.txt"}]'::jsonb) as mid`,
        [id],
      );
      await db.client.query(
        "select public.agent_record_message($1, 'agent', $2, 'Reçu', '{}'::jsonb, '[]'::jsonb, $3)",
        [id, agent, mid],
      );
      const rows = (
        await db.client.query(
          "select sender_type::text as s, jsonb_array_length(attachments) as n, reply_to_message_id is not null as r from public.messages order by sender_type::text",
        )
      ).rows;
      expect(rows).toEqual([
        { s: "agent", n: 0, r: true },
        { s: "user", n: 1, r: false },
      ]);
      await refused(
        "select public.agent_record_message($1, 'agent', $2, 'Intrus')",
        [id, stranger],
        /ne participe pas/,
      );
      await refused("select public.agent_record_message($1, 'user', null, '  ')", [id], /vide/);
      await reset();
    });
  });

  it("recherche plein texte (français) dans les messages et les titres, avec extrait", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(boss);
      const a = (
        await one("select public.agent_start_conversation($1, 'Budget annuel') as id", [agent])
      ).id;
      const b = (
        await one("select public.agent_start_conversation($1, 'Recrutement') as id", [agent])
      ).id;
      await db.client.query(
        "select public.agent_record_message($1, 'user', null, 'Nous devons réviser les prévisions de trésorerie du trimestre.')",
        [a],
      );
      await db.client.query(
        "select public.agent_record_message($1, 'user', null, 'Ouvrir deux postes de développeurs.')",
        [b],
      );

      const byMessage = (
        await db.client.query("select * from public.search_conversations('prévision trésorerie')")
      ).rows;
      expect(byMessage.map((r) => r.conversation_id)).toEqual([a]);
      expect(String(byMessage[0].snippet)).toContain("<<");
      const byTitle = (await db.client.query("select * from public.search_conversations('recrut')"))
        .rows;
      expect(byTitle.map((r) => r.conversation_id)).toEqual([b]);
      expect(
        (await db.client.query("select * from public.search_conversations('zzzinconnu')")).rows,
      ).toHaveLength(0);
      // un caractère joker n'est pas interprété
      expect(
        (await db.client.query("select * from public.search_conversations('%%')")).rows,
      ).toHaveLength(0);

      await db.client.query("select public.conversation_update($1, null, 'archived')", [a]);
      expect(
        (await db.client.query("select * from public.search_conversations('trésorerie')")).rows,
      ).toHaveLength(0);
      expect(
        (
          await db.client.query(
            "select * from public.search_conversations('trésorerie', null, 'archived')",
          )
        ).rows,
      ).toHaveLength(1);
      await reset();
    });
  });

  it("salles partagées : création, composition, mission d'équipe, livrable commun", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const director = async () =>
        insertAgent(db.client, await insertDepartment(db.client), "director");
      const [a, b, c, outsider] = [
        await director(),
        await director(),
        await director(),
        await director(),
      ];
      await as(boss);
      await refused("select public.agent_start_room('group', 'Solo', $1::uuid[])", [[a]], /2 à 12/);
      await refused(
        "select public.agent_start_room('direct', 'x', $1::uuid[])",
        [[a, b]],
        /invalide/,
      );

      const room = (
        await one("select public.agent_start_room('group', 'Comité', $1::uuid[]) as id", [[a, b]])
      ).id;
      expect(
        (
          await db.client.query(
            "select count(*)::int as n from public.conversation_participants where conversation_id = $1 and agent_id is not null",
            [room],
          )
        ).rows[0].n,
      ).toBe(2);
      // c rejoint, b part, puis revient
      await db.client.query("select public.conversation_set_participants($1, $2::uuid[])", [
        room,
        [a, c],
      ]);
      const active = async () =>
        (
          await db.client.query(
            "select agent_id from public.conversation_participants where conversation_id = $1 and agent_id is not null and left_at is null order by agent_id",
            [room],
          )
        ).rows
          .map((r) => r.agent_id)
          .sort();
      expect(await active()).toEqual([a, c].sort());
      await refused(
        "select public.agent_record_message($1, 'agent', $2, 'Je suis parti')",
        [room, b],
        /ne participe pas/,
      );
      await db.client.query("select public.conversation_set_participants($1, $2::uuid[])", [
        room,
        [a, b, c],
      ]);
      expect(await active()).toEqual([a, b, c].sort());

      const team = await one(
        "select * from public.agent_create_team_mission($1, $2::uuid[], 'Plan 2027', 'Cadrer', 'high')",
        [a, [b, c]],
      );
      expect(String(team.reference)).toMatch(/^M-/);
      const roles = (
        await db.client.query(
          "select agent_id, role::text as role from public.mission_assignments where mission_id = $1",
          [team.mission_id],
        )
      ).rows;
      expect(roles).toHaveLength(3);
      expect(roles.find((r) => r.role === "lead")?.agent_id).toBe(a);
      expect(
        (
          await one(
            "select kind::text as kind, mission_id from public.conversations where id = $1",
            [team.conversation_id],
          )
        ).kind,
      ).toBe("mission");
      expect(
        (
          await one("select created_by_user_id from public.missions where id = $1", [
            team.mission_id,
          ])
        ).created_by_user_id,
      ).toBe(boss);

      const report = (
        await one(
          "select public.agent_publish_deliverable($1, $2, 'Plan 2027', 'Résumé', 'Contenu complet') as id",
          [a, team.mission_id],
        )
      ).id;
      expect(
        await one(
          "select status::text as status, mission_id, author_agent_id from public.reports where id = $1",
          [report],
        ),
      ).toEqual({ status: "published", mission_id: team.mission_id, author_agent_id: a });
      expect(
        (await one("select result_summary from public.missions where id = $1", [team.mission_id]))
          .result_summary,
      ).toBe("Résumé");
      await refused(
        "select public.agent_publish_deliverable($1, $2, 't', 's', 'c')",
        [outsider, team.mission_id],
        /pas affecté/,
      );
      await reset();
    });
  });

  it("sans agents.invoke, tout est refusé ; la lecture reste réservée au PDG", async () => {
    await inRollback(db.client, async () => {
      const admin = await insertUser(db.client, "administrator");
      const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
      await as(admin);
      await refused("select public.conversation_update($1, 'x')", [agent], /Droit insuffisant/);
      await refused(
        "select public.agent_start_room('group','x',$1::uuid[])",
        [[agent, agent]],
        /Droit insuffisant/,
      );
      expect(
        (await db.client.query("select * from public.search_conversations('x')")).rows,
      ).toHaveLength(0);
      await reset();
    });
  });
});
