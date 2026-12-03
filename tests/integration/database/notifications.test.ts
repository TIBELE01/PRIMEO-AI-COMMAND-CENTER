import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  inRollback,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("Notifications — garanties de la base", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  async function notify(userId: string, title: string, extra = "") {
    const { rows } = await db.client.query<{ id: string }>(
      `insert into public.notifications (user_id, type, severity, title ${extra ? "," + extra.split("=")[0] : ""})
       values ($1, 'alert', 'warning', $2 ${extra ? ", " + extra.split("=")[1] : ""}) returning id`,
      [userId, title],
    );
    return rows[0]!.id;
  }

  async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    await db.client.query("set local role authenticated");
    await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    return fn();
  }

  it("un utilisateur lit ses notifications et pas celles des autres", async () => {
    await inRollback(db.client, async () => {
      const alice = await insertUser(db.client, "executive");
      const bob = await insertUser(db.client, "observer");
      await notify(alice, "Pour Alice");
      await notify(bob, "Pour Bob");
      await asUser(alice, async () => {
        const { rows } = await db.client.query<{ title: string }>(
          "select title from public.notifications",
        );
        expect(rows.map((row) => row.title)).toEqual(["Pour Alice"]);
      });
    });
  });

  it("un utilisateur marque ses notifications lues, puis non lues", async () => {
    await inRollback(db.client, async () => {
      const alice = await insertUser(db.client, "executive");
      const id = await notify(alice, "À lire");
      await asUser(alice, async () => {
        await db.client.query("update public.notifications set read_at = now() where id = $1", [
          id,
        ]);
        const read = await db.client.query(
          "select read_at from public.notifications where id = $1",
          [id],
        );
        expect(read.rows[0].read_at).not.toBeNull();
        await db.client.query("update public.notifications set read_at = null where id = $1", [id]);
        const unread = await db.client.query(
          "select read_at from public.notifications where id = $1",
          [id],
        );
        expect(unread.rows[0].read_at).toBeNull();
      });
    });
  });

  it("ne permet pas de marquer la notification d'un autre utilisateur", async () => {
    await inRollback(db.client, async () => {
      const alice = await insertUser(db.client, "executive");
      const bob = await insertUser(db.client, "observer");
      const bobsId = await notify(bob, "Pour Bob");
      await asUser(alice, async () => {
        const result = await db.client.query(
          "update public.notifications set read_at = now() where id = $1",
          [bobsId],
        );
        expect(result.rowCount).toBe(0);
      });
      // Retour au rôle administrateur : la ligne de Bob n'est pas visible sous le rôle d'Alice.
      await db.client.query("reset role");
      const check = await db.client.query(
        "select read_at from public.notifications where id = $1",
        [bobsId],
      );
      expect(check.rows[0].read_at).toBeNull();
    });
  });

  it("interdit de modifier un autre champ que read_at, même pour son propriétaire", async () => {
    await expect(
      inRollback(db.client, async () => {
        const alice = await insertUser(db.client, "executive");
        const id = await notify(alice, "Titre d'origine");
        await asUser(alice, () =>
          db.client.query("update public.notifications set title = 'Falsifié' where id = $1", [id]),
        );
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("interdit aussi la modification d'un autre champ au backend (service_role)", async () => {
    await expect(
      inRollback(db.client, async () => {
        const alice = await insertUser(db.client, "executive");
        const id = await notify(alice, "Titre d'origine");
        await db.client.query("set local role service_role");
        await db.client.query("update public.notifications set title = 'Falsifié' where id = $1", [
          id,
        ]);
      }),
    ).rejects.toThrow(/seul son état de lecture/);
  });

  it("interdit de créer une notification depuis le navigateur", async () => {
    await expect(
      inRollback(db.client, async () => {
        const alice = await insertUser(db.client, "executive");
        await asUser(alice, () =>
          db.client.query(
            "insert into public.notifications (user_id, type, title) values ($1, 'system', 'Auto-envoyée')",
            [alice],
          ),
        );
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("dédoublonne par clé et par utilisateur", async () => {
    await expect(
      inRollback(db.client, async () => {
        const alice = await insertUser(db.client, "executive");
        await notify(alice, "Alerte", "dedupe_key='erreur-42'");
        await notify(alice, "Alerte bis", "dedupe_key='erreur-42'");
      }),
    ).rejects.toThrow(/notifications_dedupe_idx/);

    await inRollback(db.client, async () => {
      const alice = await insertUser(db.client, "executive");
      const bob = await insertUser(db.client, "executive");
      await notify(alice, "Alerte", "dedupe_key='erreur-42'");
      await notify(bob, "Alerte", "dedupe_key='erreur-42'");
      await notify(alice, "Sans clé");
      await notify(alice, "Sans clé non plus");
    });
  });

  it("permet l'écriture « ignorer les doublons » utilisée par le backend (ON CONFLICT)", async () => {
    await inRollback(db.client, async () => {
      const alice = await insertUser(db.client, "executive");
      const insert = () =>
        db.client.query(
          `insert into public.notifications (user_id, type, title, dedupe_key)
           values ($1, 'system', 'Alerte', 'erreur-7')
           on conflict (user_id, dedupe_key) do nothing returning id`,
          [alice],
        );
      expect((await insert()).rowCount).toBe(1);
      expect((await insert()).rowCount).toBe(0);
    });
  });

  it.each([
    ["un lien externe", "//site-malveillant.test"],
    ["un lien avec barre oblique inversée", "/\\site-malveillant.test"],
    ["un lien absolu", "https://site-malveillant.test"],
    ["un lien relatif", "missions"],
  ])("refuse %s comme destination", async (_label, link) => {
    await expect(
      inRollback(db.client, async () => {
        const alice = await insertUser(db.client, "executive");
        await db.client.query(
          "insert into public.notifications (user_id, type, title, link_path) values ($1, 'system', 'Lien', $2)",
          [alice, link],
        );
      }),
    ).rejects.toThrow(/notifications_link_path/);
  });

  it("accepte les chemins internes et borne la longueur du titre", async () => {
    await inRollback(db.client, async () => {
      const alice = await insertUser(db.client, "executive");
      for (const link of ["/", "/missions", "/missions/M-2026-000001?tab=resume"]) {
        await db.client.query(
          "insert into public.notifications (user_id, type, title, link_path) values ($1, 'system', 'Lien', $2)",
          [alice, link],
        );
      }
    });
    await expect(
      inRollback(db.client, async () => {
        const alice = await insertUser(db.client, "executive");
        await notify(alice, "x".repeat(201));
      }),
    ).rejects.toThrow(/notifications_title_length/);
  });
});
