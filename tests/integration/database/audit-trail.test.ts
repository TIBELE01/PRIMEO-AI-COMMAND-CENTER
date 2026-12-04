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

interface LogRow {
  action: string;
  actor_type: string;
  actor_user_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  outcome: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON libre inspecté par les assertions
  details: Record<string, any>;
}

describe.skipIf(!TEST_DATABASE_URL)("Journal d'audit transversal — garanties de la base", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  async function logsSince(marker: number, filter = "true"): Promise<LogRow[]> {
    const { rows } = await db.client.query<LogRow>(
      `select action, actor_type, actor_user_id, entity_type, entity_id, outcome, details
         from public.activity_logs where id > $1 and ${filter} order by id`,
      [marker],
    );
    return rows;
  }
  async function marker(): Promise<number> {
    const { rows } = await db.client.query<{ m: string }>(
      "select coalesce(max(id), 0) as m from public.activity_logs",
    );
    return Number(rows[0]!.m);
  }

  it("journalise la création d'une direction, attribuée au système sans acteur connu", async () => {
    await inRollback(db.client, async () => {
      const before = await marker();
      const id = await insertDepartment(db.client, "audit-creation");
      const [entry] = await logsSince(before, "entity_type = 'departments'");
      expect(entry).toMatchObject({
        action: "departments.created",
        actor_type: "system",
        actor_user_id: null,
        entity_type: "departments",
        entity_id: id,
        outcome: "success",
      });
      expect(entry!.details).toMatchObject({
        operation: "insert",
        after: { slug: "audit-creation" },
      });
    });
  });

  it("journalise une modification avec les valeurs avant / après, et ignore les mises à jour sans effet", async () => {
    await inRollback(db.client, async () => {
      const department = await insertDepartment(db.client);
      const before = await marker();
      await db.client.query("update public.departments set name = 'Nouveau nom' where id = $1", [
        department,
      ]);
      await db.client.query("update public.departments set updated_at = now() where id = $1", [
        department,
      ]);
      await db.client.query("update public.departments set name = 'Nouveau nom' where id = $1", [
        department,
      ]);
      const entries = await logsSince(before, "entity_type = 'departments'");
      expect(entries).toHaveLength(1);
      expect(entries[0]!.action).toBe("departments.updated");
      expect(entries[0]!.details.changes.name).toMatchObject({ new: "Nouveau nom" });
      expect(entries[0]!.details.changes.name.old).toContain("Direction");
    });
  });

  it("journalise une suppression avec l'état supprimé", async () => {
    await inRollback(db.client, async () => {
      const department = await insertDepartment(db.client, "audit-suppression");
      const before = await marker();
      await db.client.query("delete from public.departments where id = $1", [department]);
      const [entry] = await logsSince(before, "entity_type = 'departments'");
      expect(entry).toMatchObject({ action: "departments.deleted", entity_id: department });
      expect(entry!.details.before.slug).toBe("audit-suppression");
    });
  });

  it("attribue l'écriture à la personne connectée (auth.uid) et ignore les préférences", async () => {
    await inRollback(db.client, async () => {
      const me = await insertUser(db.client, "executive");
      const before = await marker();
      await db.client.query("set local role authenticated");
      await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [me]);
      await db.client.query(
        `update public.users set preferences = '{"theme":"dark"}' where id = $1`,
        [me],
      );
      await db.client.query("update public.users set job_title = 'PDG' where id = $1", [me]);
      await db.client.query("reset role");
      const entries = await logsSince(before, "entity_type = 'users'");
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        action: "users.updated",
        actor_type: "user",
        actor_user_id: me,
      });
      expect(Object.keys(entries[0]!.details.changes)).toEqual(["job_title"]);
    });
  });

  it("repère un changement de rôle et de désactivation, avec l'acteur déclaré par le backend", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const target = await insertUser(db.client, "observer");
      const before = await marker();
      await db.client.query("select set_config('app.actor_user_id', $1, true)", [boss]);
      await db.client.query("select set_config('app.request_id', 'req-42', true)");
      await db.client.query("update public.users set role = 'administrator' where id = $1", [
        target,
      ]);
      await db.client.query("update public.users set is_active = false where id = $1", [target]);
      const entries = await logsSince(before, "entity_type = 'users'");
      expect(entries.map((entry) => entry.action)).toEqual([
        "users.role_changed",
        "users.activation_changed",
      ]);
      expect(entries[0]).toMatchObject({ actor_user_id: boss, entity_id: target });
      expect(entries[0]!.details.changes.role).toEqual({ old: "observer", new: "administrator" });
      const { rows } = await db.client.query(
        "select request_id from public.activity_logs where id > $1 order by id limit 1",
        [before],
      );
      expect(rows[0].request_id).toBe("req-42");
    });
  });

  it("ne copie jamais les secrets : seul le fait qu'ils ont changé est journalisé", async () => {
    await inRollback(db.client, async () => {
      const { rows: integration } = await db.client.query(
        `insert into public.integrations (slug, provider, name) values ('audit-int', 'other', 'Test') returning id`,
      );
      const before = await marker();
      const { rows: secret } = await db.client.query(
        `insert into public.integration_secrets (integration_id, name, ciphertext, iv, auth_tag, fingerprint)
         values ($1, 'cle_api', '\\xdeadbeef', '\\x000000000000000000000000', '\\x00000000000000000000000000000000', 'f1ngerprint')
         returning id`,
        [integration[0].id],
      );
      await db.client.query(
        `update public.integration_secrets set ciphertext = '\\xcafebabe', fingerprint = 'autre' where id = $1`,
        [secret[0].id],
      );
      const entries = await logsSince(before, "entity_type = 'integration_secrets'");
      const serialized = JSON.stringify(entries);
      expect(entries.map((entry) => entry.action)).toEqual([
        "integration_secrets.created",
        "integration_secrets.updated",
      ]);
      for (const secretValue of ["deadbeef", "cafebabe", "f1ngerprint", "autre"]) {
        expect(serialized).not.toContain(secretValue);
      }
      expect(entries[1]!.details.changes.ciphertext).toEqual({ changed: true });
      expect(entries[0]!.details.after.name).toBe("cle_api");
    });
  });

  it("tronque les textes très longs", async () => {
    await inRollback(db.client, async () => {
      const before = await marker();
      await db.client.query(
        "insert into public.departments (slug, name, description) values ('audit-long', 'Long', repeat('x', 5000))",
      );
      const [entry] = await logsSince(before, "entity_type = 'departments'");
      expect(entry!.details.after.description.length).toBeLessThanOrEqual(301);
    });
  });

  it("journalise la modification d'un agent", async () => {
    await inRollback(db.client, async () => {
      const department = await insertDepartment(db.client);
      const agent = await insertAgent(db.client, department);
      const before = await marker();
      await db.client.query("update public.agents set status = 'paused' where id = $1", [agent]);
      const entries = await logsSince(before, "entity_type = 'agents'");
      expect(entries[0]!.action).toBe("agents.updated");
      expect(entries[0]!.details.changes.status).toEqual({ old: "active", new: "paused" });
    });
  });

  describe("record_activity", () => {
    it("enregistre une action métier explicite (service_role)", async () => {
      await inRollback(db.client, async () => {
        const me = await insertUser(db.client, "executive");
        const before = await marker();
        await db.client.query("set local role service_role");
        const { rows } = await db.client.query(
          "select public.record_activity('files.downloaded', 'success', $1, 'files', null, $2, 'req-9') as id",
          [me, JSON.stringify({ name: "rapport.pdf" })],
        );
        await db.client.query("reset role");
        expect(Number(rows[0].id)).toBeGreaterThan(before);
        const [entry] = await logsSince(before, "action = 'files.downloaded'");
        expect(entry).toMatchObject({ actor_user_id: me, actor_type: "user", outcome: "success" });
      });
    });

    it.each(["anon", "authenticated"])("est refusée au rôle %s", async (role) => {
      await expect(
        inRollback(db.client, async () => {
          await db.client.query(`set local role ${role}`);
          await db.client.query("select public.record_activity('x.y')");
        }),
      ).rejects.toThrow(/permission denied/);
    });

    it("refuse un nom d'action mal formé", async () => {
      await expect(
        inRollback(db.client, async () => {
          await db.client.query("select public.record_activity('Mauvais Nom')");
        }),
      ).rejects.toThrow();
    });
  });

  it("le journal ne peut être ni modifié ni supprimé, et la chaîne reste intègre", async () => {
    await db.client.query("select public.record_activity('audit.verification')");
    await expect(db.client.query("update public.activity_logs set action = 'a.b'")).rejects.toThrow(
      /ajout seul/,
    );
    const { rows } = await db.client.query("select * from private.verify_activity_logs_chain()");
    expect(rows).toEqual([]);
  });
});
