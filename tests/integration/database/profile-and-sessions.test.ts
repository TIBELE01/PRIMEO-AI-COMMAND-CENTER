import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  inRollback,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("Profil et sessions — garanties de la base", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  async function asUser(userId: string) {
    await db.client.query("set local role authenticated");
    await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  }

  async function addSession(userId: string, extra = "") {
    const id = randomUUID();
    await db.client.query(
      `insert into auth.sessions (id, user_id, created_at, updated_at, aal, user_agent, ip ${extra ? "," + extra.split("=")[0] : ""})
       values ($1, $2, now(), now(), 'aal1', 'Firefox', '203.0.113.7' ${extra ? "," + extra.split("=")[1] : ""})`,
      [id, userId],
    );
    return id;
  }

  describe("profil", () => {
    it("la personne modifie son nom, son téléphone, sa fonction et ses préférences", async () => {
      await inRollback(db.client, async () => {
        const me = await insertUser(db.client, "executive");
        await asUser(me);
        const result = await db.client.query(
          `update public.users set full_name = 'Awa Diallo', phone = '+221 77 000 00 00',
             job_title = 'PDG', preferences = '{"theme":"dark"}' where id = $1`,
          [me],
        );
        expect(result.rowCount).toBe(1);
        const { rows } = await db.client.query(
          "select full_name, preferences from public.users where id = $1",
          [me],
        );
        expect(rows[0]).toMatchObject({ full_name: "Awa Diallo", preferences: { theme: "dark" } });
      });
    });

    it.each([
      ["son rôle", "role = 'observer'"],
      ["son état actif", "is_active = false"],
      ["son e-mail", "email = 'pirate@exemple.test'"],
      ["l'obligation de double authentification", "mfa_required = false"],
    ])("ne permet pas de modifier %s", async (_label, assignment) => {
      await expect(
        inRollback(db.client, async () => {
          const me = await insertUser(db.client, "executive");
          await asUser(me);
          await db.client.query(`update public.users set ${assignment} where id = $1`, [me]);
        }),
      ).rejects.toThrow(/permission denied/);
    });

    it("ne permet pas de modifier le profil d'une autre personne", async () => {
      await inRollback(db.client, async () => {
        const me = await insertUser(db.client, "executive");
        const other = await insertUser(db.client, "observer");
        await asUser(me);
        const result = await db.client.query(
          "update public.users set full_name = 'Piraté' where id = $1",
          [other],
        );
        expect(result.rowCount).toBe(0);
      });
    });

    it("un compte désactivé ne peut plus rien modifier", async () => {
      await inRollback(db.client, async () => {
        const me = await insertUser(db.client, "observer");
        await db.client.query("update public.users set is_active = false where id = $1", [me]);
        await asUser(me);
        const result = await db.client.query(
          "update public.users set full_name = 'X' where id = $1",
          [me],
        );
        expect(result.rowCount).toBe(0);
      });
    });

    it.each([
      ["un nom vide", "full_name = '   '", /users_full_name_length/],
      ["un nom démesuré", `full_name = '${"a".repeat(121)}'`, /users_full_name_length/],
      ["un téléphone démesuré", `phone = '${"1".repeat(31)}'`, /users_phone_length/],
      [
        "des préférences qui ne sont pas un objet",
        "preferences = '[1]'",
        /users_preferences_is_object/,
      ],
      [
        "des préférences démesurées",
        `preferences = '{"x":"${"a".repeat(4100)}"}'`,
        /users_preferences_size/,
      ],
    ])("refuse %s", async (_label, assignment, pattern) => {
      await expect(
        inRollback(db.client, async () => {
          const me = await insertUser(db.client, "executive");
          await asUser(me);
          await db.client.query(`update public.users set ${assignment} where id = $1`, [me]);
        }),
      ).rejects.toThrow(pattern);
    });
  });

  describe("sessions", () => {
    it("liste uniquement mes sessions non expirées, la plus récente d'abord", async () => {
      await inRollback(db.client, async () => {
        const me = await insertUser(db.client, "executive");
        const other = await insertUser(db.client, "observer");
        const mine = await addSession(me);
        await addSession(me, "not_after='2000-01-01'");
        await addSession(other);
        await asUser(me);
        const { rows } = await db.client.query("select * from public.list_my_sessions()");
        expect(rows.map((row) => row.id)).toEqual([mine]);
        expect(rows[0]).toMatchObject({ user_agent: "Firefox", ip: "203.0.113.7", aal: "aal1" });
      });
    });

    it("révoque ma session, mais jamais celle d'une autre personne", async () => {
      await inRollback(db.client, async () => {
        const me = await insertUser(db.client, "executive");
        const other = await insertUser(db.client, "observer");
        const mine = await addSession(me);
        const theirs = await addSession(other);
        await asUser(me);
        expect(
          (await db.client.query("select public.revoke_my_session($1) as ok", [theirs])).rows[0].ok,
        ).toBe(false);
        expect(
          (await db.client.query("select public.revoke_my_session($1) as ok", [mine])).rows[0].ok,
        ).toBe(true);
        await db.client.query("reset role");
        const { rows } = await db.client.query("select id from auth.sessions");
        expect(rows.map((row) => row.id)).toEqual([theirs]);
      });
    });

    it("sans identité (anonyme), les fonctions ne sont pas exécutables", async () => {
      await expect(
        inRollback(db.client, async () => {
          await db.client.query("set local role anon");
          await db.client.query("select * from public.list_my_sessions()");
        }),
      ).rejects.toThrow(/permission denied/);
      await expect(
        inRollback(db.client, async () => {
          await db.client.query("set local role anon");
          await db.client.query("select public.revoke_my_session($1)", [randomUUID()]);
        }),
      ).rejects.toThrow(/permission denied/);
    });

    it("la table des sessions n'est lisible directement par aucun rôle exposé", async () => {
      await expect(
        inRollback(db.client, async () => {
          const me = await insertUser(db.client, "executive");
          await addSession(me);
          await asUser(me);
          await db.client.query("select * from auth.sessions");
        }),
      ).rejects.toThrow(/permission denied/);
    });
  });
});
