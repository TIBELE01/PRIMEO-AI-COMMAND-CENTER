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

describe.skipIf(!TEST_DATABASE_URL)(
  "Espace de conversation — réécriture, recherche, dossiers",
  () => {
    let db: TestDatabase;
    beforeAll(async () => {
      db = await createTestDatabase();
    }, 60_000);
    afterAll(async () => {
      await db?.close();
    });

    let current = "";
    const as = async (userId: string) => {
      current = userId;
      await db.client.query("set local role authenticated");
      await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    };
    const reset = () => db.client.query("reset role");
    const rows = async (sql: string, params: unknown[] = []) =>
      (await db.client.query(sql, params)).rows as Record<string, unknown>[];
    const one = async (sql: string, params: unknown[] = []) => (await rows(sql, params))[0] ?? {};
    const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
      await db.client.query("savepoint refus");
      await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
      await db.client.query("rollback to savepoint refus");
    };
    // `now()` est figé dans une transaction : on espace les dates pour reproduire des requêtes distinctes.
    let tick = 0;
    const say = async (
      conv: unknown,
      sender: "user" | "agent",
      agent: unknown,
      text: string,
      meta = "{}",
    ) => {
      const id = (
        await one("select public.agent_record_message($1, $2, $3, $4, $5::jsonb) as id", [
          conv,
          sender,
          sender === "agent" ? agent : null,
          text,
          meta,
        ])
      ).id as string;
      tick += 1;
      await db.client.query("reset role");
      await db.client.query(
        "update public.messages set created_at = now() - interval '1 hour' + make_interval(secs => $2) where id = $1",
        [id, tick],
      );
      await as(current);
      return id;
    };

    it("réécriture : marque le message et les suivants, sans rien supprimer", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
        await as(boss);
        const { id } = await one("select public.agent_start_conversation($1, 'hello') as id", [
          agent,
        ]);
        await db.client.query("reset role");
        await db.client.query("delete from public.messages where conversation_id = $1", [id]);
        await as(boss);
        const u1 = await say(id, "user", agent, "première question");
        await db.client.query("select pg_sleep(0.01)");
        const a1 = await say(id, "agent", agent, "première réponse");
        await db.client.query("select pg_sleep(0.01)");
        const u2 = await say(id, "user", agent, "seconde question");
        await db.client.query("select pg_sleep(0.01)");
        await say(id, "agent", agent, "seconde réponse");

        await refused(
          "select public.conversation_rewind($1, $2, 'user')",
          [id, a1],
          /ne peut pas être réécrit/,
        );
        await refused(
          "select public.conversation_rewind($1, $2)",
          [id, "00000000-0000-4000-8000-000000000000"],
          /introuvable/,
        );
        const n = (await one("select public.conversation_rewind($1, $2, 'user') as n", [id, u2])).n;
        expect(n).toBe(2);
        const active = await rows(
          "select content from public.messages where conversation_id = $1 and superseded_at is null order by created_at",
          [id],
        );
        expect(active.map((m) => m.content)).toContain("première réponse");
        expect(active.map((m) => m.content)).not.toContain("seconde question");
        expect(
          (
            await one("select count(*)::int as n from public.messages where conversation_id = $1", [
              id,
            ])
          ).n,
        ).toBeGreaterThanOrEqual(4);
        // Un message déjà remplacé ne peut plus être ciblé.
        await refused("select public.conversation_rewind($1, $2)", [id, u2], /introuvable/);
        expect(u1).toBeTruthy();
        await reset();
      });
    });

    it("recherche de messages : mot-clé, directeur, période, type, tri, total ; messages remplacés exclus", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const dept = await insertDepartment(db.client);
        const finance = await insertAgent(db.client, dept, "director");
        const rh = await insertAgent(db.client, await insertDepartment(db.client), "director");
        await as(boss);
        const c1 = (
          await one("select public.agent_start_conversation($1, 'budget') as id", [finance])
        ).id;
        const c2 = (
          await one("select public.agent_start_conversation($1, 'recrutement') as id", [rh])
        ).id;
        await say(c1, "user", finance, "Quel est le budget du trimestre ?");
        await say(c1, "agent", finance, "Le budget du trimestre est de 120 k€.");
        await say(
          c1,
          "agent",
          finance,
          "Je propose de geler le budget marketing.",
          JSON.stringify({ toolCalls: [{ tool: "propose_decision", status: "ok", summary: "x" }] }),
        );
        await say(
          c1,
          "agent",
          finance,
          "Synthèse du budget.",
          JSON.stringify({ kind: "synthesis" }),
        );
        await say(c2, "agent", rh, "Le recrutement du développeur est lancé.");

        const search = (args: string) => rows(`select * from public.search_messages(${args})`);
        const all = await search("'budget'");
        expect(all.length).toBe(4);
        expect(String(all[0]?.snippet)).toContain("<<");
        expect(Number(all[0]?.total_count)).toBe(4);
        expect((await search("null, $$" + finance + "$$::uuid")).length).toBe(4);
        expect((await search("'recrutement', $$" + finance + "$$::uuid")).length).toBe(0);
        expect((await search("'budget', null, null, null, 'decision'")).length).toBe(1);
        expect((await search("'budget', null, null, null, 'report'")).length).toBe(1);
        expect((await search("'budget', null, now() + interval '1 day'")).length).toBe(0);
        const oldest = await search("'budget', null, null, null, null, 'oldest'");
        const recent = await search("'budget', null, null, null, null, 'recent'");
        expect(oldest[0]?.message_id).not.toBe(recent[0]?.message_id);
        expect(
          (await search("'budget', null, null, null, null, 'relevance', null, 2, 0")).length,
        ).toBe(2);
        expect(
          Number(
            (await search("'budget', null, null, null, null, 'relevance', null, 2, 0"))[0]
              ?.total_count,
          ),
        ).toBe(4);
        await refused(
          "select * from public.search_messages('budget', null, null, null, 'xxx')",
          [],
          /Type de message/,
        );
        await refused("select * from public.search_messages('b')", [], /2 à 200/);

        const first = (
          await rows("select id from public.messages where content like 'Synthèse%'")
        )[0]?.id;
        await db.client.query("select public.conversation_rewind($1, $2)", [c1, first]);
        expect((await search("'Synthèse'")).length).toBe(0);
        await reset();
      });
    });

    it("modèles de messages : propriétaire seul, raccourci unique", async () => {
      await inRollback(db.client, async () => {
        const a = await insertUser(db.client, "executive");
        const b = await insertUser(db.client, "executive");
        await as(a);
        await db.client.query(
          "insert into public.message_templates (title, body, shortcut) values ('Hebdo', 'Rapport {{semaine}}', 'hebdo')",
        );
        await refused(
          "insert into public.message_templates (title, body, shortcut) values ('Autre', 'x', 'hebdo')",
          [],
          /duplicate|uniq/,
        );
        await refused(
          "insert into public.message_templates (title, body, shortcut) values ('Mauvais', 'x', 'Pas Bon')",
          [],
          /check/,
        );
        expect((await rows("select 1 from public.message_templates")).length).toBe(1);
        await reset();
        await as(b);
        expect((await rows("select 1 from public.message_templates")).length).toBe(0);
        await reset();
      });
    });

    it("dossiers et épinglage : organisation par le PDG, dossier d'autrui refusé", async () => {
      await inRollback(db.client, async () => {
        const a = await insertUser(db.client, "executive");
        const b = await insertUser(db.client, "executive");
        const agent = await insertAgent(db.client, await insertDepartment(db.client), "director");
        await as(a);
        const folder = (
          await one(
            "insert into public.conversation_folders (name, color) values ('Finance Q1', 'green') returning id",
          )
        ).id;
        await refused(
          "insert into public.conversation_folders (name) values ('finance q1')",
          [],
          /duplicate|uniq/,
        );
        const conv = (await one("select public.agent_start_conversation($1, 'x') as id", [agent]))
          .id;
        await db.client.query("select public.conversation_organize($1, true, $2)", [conv, folder]);
        expect(
          await one(
            "select pinned_at is not null as pinned, folder_id = $2 as filed from public.conversations where id = $1",
            [conv, folder],
          ),
        ).toEqual({ pinned: true, filed: true });
        await db.client.query("select public.conversation_organize($1, false, null, true)", [conv]);
        expect(
          await one("select pinned_at, folder_id from public.conversations where id = $1", [conv]),
        ).toEqual({ pinned_at: null, folder_id: null });
        await db.client.query("select public.conversation_organize($1, true, $2)", [conv, folder]);
        await db.client.query("delete from public.conversation_folders where id = $1", [folder]);
        expect(
          (await one("select folder_id from public.conversations where id = $1", [conv])).folder_id,
        ).toBeNull();
        await reset();
        await as(b);
        await refused(
          "select public.conversation_organize($1, true, $2)",
          [conv, folder],
          /Dossier introuvable/,
        );
        await reset();
      });
    });
  },
);
