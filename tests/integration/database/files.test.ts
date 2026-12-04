import { randomUUID } from "node:crypto";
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

describe.skipIf(!TEST_DATABASE_URL)("Fichiers et stockage — garanties de la base", () => {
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
  const reset = () => db.client.query("reset role");

  async function insertFile(userId: string, overrides: Partial<Record<string, unknown>> = {}) {
    const id = randomUUID();
    const values = {
      storage_path: `report/${id}/rapport.pdf`,
      original_name: "Rapport mensuel.pdf",
      mime_type: "application/pdf",
      size_bytes: 2048,
      sha256: "a".repeat(64),
      category: "report",
      ...overrides,
    };
    const { rows } = await db.client.query(
      `insert into public.files (id, storage_path, original_name, mime_type, size_bytes, sha256, category, uploaded_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [
        id,
        values.storage_path,
        values.original_name,
        values.mime_type,
        values.size_bytes,
        values.sha256,
        values.category,
        userId,
      ],
    );
    return rows[0].id as string;
  }

  it("le bucket est privé, limité en taille et en types", async () => {
    const { rows } = await db.client.query(
      "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'files'",
    );
    expect(rows[0].public).toBe(false);
    expect(Number(rows[0].file_size_limit)).toBe(26214400);
    expect(rows[0].allowed_mime_types).not.toContain("image/svg+xml");
    expect(rows[0].allowed_mime_types).not.toContain("text/html");
  });

  it("une personne autorisée référence un fichier, et l'opération est auditée", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      await asUser(boss);
      const id = await insertFile(boss);
      await reset();
      const { rows } = await db.client.query(
        "select actor_user_id, details from public.activity_logs where action = 'files.created' and entity_id = $1",
        [id],
      );
      expect(rows[0].actor_user_id).toBe(boss);
      expect(rows[0].details.after.original_name).toBe("Rapport mensuel.pdf");
    });
  });

  it.each([
    [
      "un type interdit (SVG)",
      { mime_type: "image/svg+xml", storage_path: `other/${randomUUID()}/a.svg` },
      /check/,
    ],
    [
      "un type interdit (HTML)",
      { mime_type: "text/html", storage_path: `other/${randomUUID()}/a.html` },
      /check/,
    ],
    ["un fichier vide", { size_bytes: 0 }, /check/],
    ["un fichier de plus de 25 Mo", { size_bytes: 26214401 }, /check/],
    ["une empreinte invalide", { sha256: "xyz" }, /check/],
    ["un chemin avec remontée de répertoire", { storage_path: "report/../../secret" }, /check/],
  ])("refuse %s", async (_label, overrides, message) => {
    await expect(
      inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        await insertFile(boss, overrides);
      }),
    ).rejects.toThrow(message);
  });

  it("un observateur lit les fichiers mais ne peut ni déposer ni supprimer", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const watcher = await insertUser(db.client, "observer");
      const id = await insertFile(boss);
      await asUser(watcher);
      const seen = await db.client.query("select id from public.files");
      expect(seen.rowCount).toBe(1);
      await expect(db.client.query("savepoint s").then(() => insertFile(watcher))).rejects.toThrow(
        /row-level security/,
      );
      await db.client.query("rollback to savepoint s");
      const removed = await db.client.query("delete from public.files where id = $1", [id]);
      expect(removed.rowCount).toBe(0);
    });
  });

  it("l'administrateur dépose et supprime ; on ne peut pas déposer au nom d'un autre", async () => {
    await inRollback(db.client, async () => {
      const admin = await insertUser(db.client, "administrator");
      const boss = await insertUser(db.client, "executive");
      await asUser(admin);
      const id = await insertFile(admin);
      await db.client.query("savepoint s");
      await expect(insertFile(boss)).rejects.toThrow(/row-level security/);
      await db.client.query("rollback to savepoint s");
      const removed = await db.client.query("delete from public.files where id = $1", [id]);
      expect(removed.rowCount).toBe(1);
    });
  });

  it("le réglage feature.file_uploads coupe les dépôts, pas la lecture", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const existing = await insertFile(boss);
      await db.client.query(
        "update public.app_settings set value = 'false' where key = 'feature.file_uploads'",
      );
      await asUser(boss);
      await db.client.query("savepoint s");
      await expect(insertFile(boss)).rejects.toThrow(/row-level security/);
      await db.client.query("rollback to savepoint s");
      const seen = await db.client.query("select id from public.files where id = $1", [existing]);
      expect(seen.rowCount).toBe(1);
    });
  });

  it("ne permet de modifier que la catégorie et la description", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const id = await insertFile(boss);
      await asUser(boss);
      await db.client.query(
        "update public.files set category = 'other', description = 'Note' where id = $1",
        [id],
      );
      await db.client.query("savepoint s");
      await expect(
        db.client.query("update public.files set size_bytes = 1 where id = $1", [id]),
      ).rejects.toThrow(/permission denied/);
      await db.client.query("rollback to savepoint s");
      await expect(
        db.client.query("update public.files set original_name = 'x.pdf' where id = $1", [id]),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("références depuis les autres modules", () => {
    it("rattache un fichier à une entité existante, une seule fois", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const agent = await insertAgent(db.client, await insertDepartment(db.client));
        const file = await insertFile(boss);
        await asUser(boss);
        await db.client.query(
          "insert into public.file_links (file_id, entity_type, entity_id, created_by) values ($1, 'agent', $2, $3)",
          [file, agent, boss],
        );
        await db.client.query("savepoint s");
        await expect(
          db.client.query(
            "insert into public.file_links (file_id, entity_type, entity_id, created_by) values ($1, 'agent', $2, $3)",
            [file, agent, boss],
          ),
        ).rejects.toThrow(/duplicate key/);
        await db.client.query("rollback to savepoint s");
        const { rows } = await db.client.query(
          "select entity_type from public.file_links where entity_id = $1",
          [agent],
        );
        expect(rows).toHaveLength(1);
      });
    });

    it("refuse une entité inexistante ou un type inconnu", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const file = await insertFile(boss);
        await db.client.query("savepoint s");
        await expect(
          db.client.query(
            "insert into public.file_links (file_id, entity_type, entity_id) values ($1, 'mission', $2)",
            [file, randomUUID()],
          ),
        ).rejects.toThrow(/Entité introuvable/);
        await db.client.query("rollback to savepoint s");
        await expect(
          db.client.query(
            "insert into public.file_links (file_id, entity_type, entity_id) values ($1, 'secret', $2)",
            [file, randomUUID()],
          ),
        ).rejects.toThrow(/Type d'entité inconnu/);
      });
    });

    it("supprimer un fichier supprime ses références", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const agent = await insertAgent(db.client, await insertDepartment(db.client));
        const file = await insertFile(boss);
        await db.client.query(
          "insert into public.file_links (file_id, entity_type, entity_id) values ($1, 'agent', $2)",
          [file, agent],
        );
        await db.client.query("delete from public.files where id = $1", [file]);
        const { rowCount } = await db.client.query("select 1 from public.file_links");
        expect(rowCount).toBe(0);
      });
    });
  });

  describe("objets de stockage", () => {
    async function putObject(path: string) {
      return db.client.query("insert into storage.objects (bucket_id, name) values ('files', $1)", [
        path,
      ]);
    }

    it("n'accepte un objet que s'il a été référencé par son auteur", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const other = await insertUser(db.client, "administrator");
        const id = await insertFile(boss);
        const path = (
          await db.client.query("select storage_path from public.files where id = $1", [id])
        ).rows[0].storage_path;
        await asUser(boss);
        await putObject(path);
        await db.client.query("savepoint s");
        await expect(putObject(`report/${randomUUID()}/inconnu.pdf`)).rejects.toThrow(
          /row-level security/,
        );
        await db.client.query("rollback to savepoint s");
        await reset();
        await asUser(other);
        await expect(putObject(path)).rejects.toThrow(/row-level security/);
      });
    });

    it("la lecture et la suppression suivent les permissions", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const admin = await insertUser(db.client, "administrator");
        const watcher = await insertUser(db.client, "observer");
        await db.client.query(
          "insert into storage.objects (bucket_id, name) values ('files', 'report/x/y.pdf')",
        );
        await asUser(watcher);
        expect((await db.client.query("select * from storage.objects")).rowCount).toBe(1);
        expect((await db.client.query("delete from storage.objects")).rowCount).toBe(0);
        await reset();
        await asUser(admin);
        expect((await db.client.query("delete from storage.objects")).rowCount).toBe(1);
        await reset();
        expect(boss).toBeTruthy();
      });
    });

    it("le rôle anonyme n'a aucun accès aux objets", async () => {
      await expect(
        inRollback(db.client, async () => {
          await db.client.query("set local role anon");
          await db.client.query("select * from storage.objects");
        }),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("téléchargements", () => {
    it("journalise un téléchargement avec l'auteur, et refuse sans files.read", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const id = await insertFile(boss);
        await asUser(boss);
        await db.client.query("select public.record_file_download($1)", [id]);
        await reset();
        const { rows } = await db.client.query(
          "select actor_user_id, details from public.activity_logs where action = 'files.downloaded'",
        );
        expect(rows[0].actor_user_id).toBe(boss);
        expect(rows[0].details.name).toBe("Rapport mensuel.pdf");
      });
      await expect(
        inRollback(db.client, async () => {
          const boss = await insertUser(db.client, "executive");
          const id = await insertFile(boss);
          const watcher = await insertUser(db.client, "observer");
          await db.client.query(
            "delete from public.role_permissions where role = 'observer' and permission = 'files.read'",
          );
          await asUser(watcher);
          await db.client.query("select public.record_file_download($1)", [id]);
        }),
      ).rejects.toThrow(/Permission requise : files.read/);
    });
  });
});
