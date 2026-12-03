import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  inRollback,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("Journal des erreurs — garanties de la base", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  const insertEvent = (extra = "") =>
    db.client.query(
      `insert into public.error_events (source, severity, fingerprint, name, message ${extra ? "," + extra.split("=")[0] : ""})
       values ('api', 'error', 'abcd1234', 'Error', 'panne' ${extra ? "," + extra.split("=")[1] : ""}) returning id`,
    );

  async function asUser(userId: string) {
    await db.client.query("set local role authenticated");
    await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  }

  it("le backend (service_role) peut enregistrer une erreur", async () => {
    await inRollback(db.client, async () => {
      await db.client.query("set local role service_role");
      const result = await insertEvent();
      expect(result.rowCount).toBe(1);
    });
  });

  it("un dirigeant actif lit les erreurs ; un observateur n'en voit aucune", async () => {
    await inRollback(db.client, async () => {
      const executive = await insertUser(db.client, "executive");
      const observer = await insertUser(db.client, "observer");
      await insertEvent();
      await asUser(executive);
      expect((await db.client.query("select id from public.error_events")).rowCount).toBe(1);
      await db.client.query("reset role");
      await asUser(observer);
      expect((await db.client.query("select id from public.error_events")).rowCount).toBe(0);
    });
  });

  it("aucun utilisateur connecté ne peut écrire, même un dirigeant", async () => {
    await expect(
      inRollback(db.client, async () => {
        const executive = await insertUser(db.client, "executive");
        await asUser(executive);
        await insertEvent();
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("le rôle anonyme n'a aucun accès", async () => {
    await expect(
      inRollback(db.client, async () => {
        await db.client.query("set local role anon");
        await db.client.query("select id from public.error_events");
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("un événement est immuable, même pour le backend", async () => {
    await expect(
      inRollback(db.client, async () => {
        await db.client.query("set local role service_role");
        const { rows } = await insertEvent();
        await db.client.query("update public.error_events set message = 'falsifié' where id = $1", [
          rows[0].id,
        ]);
      }),
    ).rejects.toThrow(/ne peut pas être modifié/);
  });

  it.each([
    ["une source inconnue", "update_me", "source"],
    ["une gravité inconnue", "critique", "severity"],
  ])("refuse %s", async (_label, value, column) => {
    await expect(
      inRollback(db.client, async () => {
        const source = column === "source" ? value : "api";
        const severity = column === "severity" ? value : "error";
        await db.client.query(
          "insert into public.error_events (source, severity, fingerprint, name, message) values ($1, $2, 'f', 'E', 'm')",
          [source, severity],
        );
      }),
    ).rejects.toThrow(/check constraint/);
  });

  it("borne la taille du message et exige un contexte objet", async () => {
    await expect(
      inRollback(db.client, async () => {
        await db.client.query(
          "insert into public.error_events (source, severity, fingerprint, name, message) values ('api','error','f','E', $1)",
          ["x".repeat(2001)],
        );
      }),
    ).rejects.toThrow(/check constraint/);
    await expect(
      inRollback(db.client, async () => {
        await db.client.query(
          "insert into public.error_events (source, severity, fingerprint, name, message, context) values ('api','error','f','E','m','[]')",
        );
      }),
    ).rejects.toThrow(/check constraint/);
  });

  it("garde l'événement quand l'utilisateur concerné est supprimé", async () => {
    await inRollback(db.client, async () => {
      const user = await insertUser(db.client, "executive");
      await insertEvent(`user_id='${user}'`);
      await db.client.query("delete from public.users where id = $1", [user]);
      const { rows } = await db.client.query("select user_id from public.error_events");
      expect(rows).toEqual([{ user_id: null }]);
    });
  });

  it("les utilisateurs connectés n'ont que le droit de lecture sur la table", async () => {
    const { rows } = await db.client.query<{ privilege_type: string }>(
      `select privilege_type from information_schema.table_privileges
       where table_name = 'error_events' and grantee = 'authenticated'`,
    );
    expect(rows.map((row) => row.privilege_type)).toEqual(["SELECT"]);
  });
});
