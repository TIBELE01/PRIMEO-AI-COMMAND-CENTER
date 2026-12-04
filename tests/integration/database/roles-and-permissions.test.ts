import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSION_CODES } from "@primeo/shared";
import {
  createTestDatabase,
  inRollback,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("Rôles et permissions — garanties de la base", () => {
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

  async function permissionsOf(userId: string): Promise<string[]> {
    await asUser(userId);
    const { rows } = await db.client.query<{ p: string[] }>("select public.my_permissions() as p");
    await reset();
    return rows[0]!.p;
  }

  it("le catalogue de la base correspond exactement à celui du code partagé", async () => {
    const { rows } = await db.client.query<{ code: string }>("select code from public.permissions");
    expect(rows.map((row) => row.code).sort()).toEqual([...PERMISSION_CODES].sort());
  });

  it("le PDG a toutes les permissions ; l'observateur très peu", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      const watcher = await insertUser(db.client, "observer");
      expect(await permissionsOf(boss)).toEqual([...PERMISSION_CODES].sort());
      expect(await permissionsOf(watcher)).toEqual(["files.read", "settings.read"]);
    });
  });

  it("un compte désactivé n'a aucune permission", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      await db.client.query("update public.users set is_active = false where id = $1", [boss]);
      expect(await permissionsOf(boss)).toEqual([]);
    });
  });

  it("une permission déclarée plus tard est accordée d'office au PDG", async () => {
    await inRollback(db.client, async () => {
      await db.client.query(
        "insert into public.permissions (code, category, description) values ('missions.cancel', 'Missions', 'Annuler')",
      );
      const { rows } = await db.client.query(
        "select 1 from public.role_permissions where role = 'executive' and permission = 'missions.cancel'",
      );
      expect(rows).toHaveLength(1);
    });
  });

  it("le rôle executive ne peut pas perdre une permission, même directement", async () => {
    await expect(
      inRollback(db.client, () =>
        db.client.query(
          "delete from public.role_permissions where role = 'executive' and permission = 'users.read'",
        ),
      ),
    ).rejects.toThrow(/conserve toutes les permissions/);
  });

  describe("lecture", () => {
    it("les rôles ne sont visibles qu'avec roles.read", async () => {
      await inRollback(db.client, async () => {
        const admin = await insertUser(db.client, "administrator");
        const watcher = await insertUser(db.client, "observer");
        await asUser(admin);
        const seen = await db.client.query("select * from public.role_permissions");
        await reset();
        await asUser(watcher);
        const hidden = await db.client.query("select * from public.role_permissions");
        await reset();
        expect(seen.rowCount).toBeGreaterThan(0);
        expect(hidden.rowCount).toBe(0);
      });
    });

    it("users.read donne accès à la liste des utilisateurs, mais pas son absence", async () => {
      await inRollback(db.client, async () => {
        const admin = await insertUser(db.client, "administrator");
        const watcher = await insertUser(db.client, "observer");
        await asUser(admin);
        const adminView = await db.client.query("select id from public.users");
        await reset();
        await asUser(watcher);
        const watcherView = await db.client.query("select id from public.users");
        await reset();
        expect(adminView.rowCount).toBe(2);
        expect(watcherView.rowCount).toBe(1);
      });
    });

    it("le rôle anonyme n'a aucun accès", async () => {
      await expect(
        inRollback(db.client, async () => {
          await db.client.query("set local role anon");
          await db.client.query("select * from public.permissions");
        }),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("gestion des utilisateurs", () => {
    it("le PDG change le rôle d'un collaborateur, et le changement est audité", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const target = await insertUser(db.client, "observer");
        await asUser(boss);
        await db.client.query("select public.set_user_role($1, 'administrator')", [target]);
        await reset();
        const { rows } = await db.client.query(
          "select actor_user_id, entity_id, details from public.activity_logs where action = 'users.role_changed' and entity_id = $1",
          [target],
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ actor_user_id: boss });
        expect(rows[0].details.changes.role).toEqual({ old: "observer", new: "administrator" });
      });
    });

    it.each([
      ["un administrateur sans users.manage", "administrator"],
      ["un observateur", "observer"],
    ] as const)("refuse à %s de changer un rôle", async (_label, role) => {
      await expect(
        inRollback(db.client, async () => {
          const actor = await insertUser(db.client, role);
          const target = await insertUser(db.client, "observer");
          await asUser(actor);
          await db.client.query("select public.set_user_role($1, 'administrator')", [target]);
        }),
      ).rejects.toThrow(/Permission requise : users.manage/);
    });

    it.each([
      ["son propre rôle", "select public.set_user_role($1, 'observer')", /propre rôle/],
      ["son propre état", "select public.set_user_active($1, false)", /propre compte/],
    ])("refuse de modifier %s", async (_label, sql, message) => {
      await expect(
        inRollback(db.client, async () => {
          const boss = await insertUser(db.client, "executive");
          await asUser(boss);
          await db.client.query(sql, [boss]);
        }),
      ).rejects.toThrow(message);
    });

    it.each([
      ["rétrograder", "select public.set_user_role($1, 'observer')"],
      ["désactiver", "select public.set_user_active($1, false)"],
    ])("refuse de %s le dernier dirigeant actif", async (_label, sql) => {
      await expect(
        inRollback(db.client, async () => {
          const boss = await insertUser(db.client, "executive");
          const admin = await insertUser(db.client, "administrator");
          // Un administrateur à qui l'on a confié users.manage ne peut pas écarter l'unique PDG.
          await db.client.query(
            "insert into public.role_permissions (role, permission) values ('administrator', 'users.manage')",
          );
          await asUser(admin);
          await db.client.query(sql, [boss]);
        }),
      ).rejects.toThrow(/au moins un dirigeant actif/);
    });

    it("permet de rétrograder un dirigeant quand un autre dirigeant actif reste", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const second = await insertUser(db.client, "executive");
        await asUser(boss);
        await db.client.query("select public.set_user_role($1, 'administrator')", [second]);
      });
    });

    it("invite un collaborateur (jamais comme PDG), une fois par adresse, et révoque l'invitation", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        await asUser(boss);
        const { rows } = await db.client.query<{ id: string }>(
          "select public.invite_user('  Nouveau@Primeo.Test ', 'observer') as id",
        );
        const id = rows[0]!.id;
        const invitation = await db.client.query(
          "select email, role, invited_by_user_id from public.user_invitations where id = $1",
          [id],
        );
        expect(invitation.rows[0]).toEqual({
          email: "nouveau@primeo.test",
          role: "observer",
          invited_by_user_id: boss,
        });
        const revoked = await db.client.query("select public.revoke_invitation($1) as ok", [id]);
        expect(revoked.rows[0].ok).toBe(true);
        const again = await db.client.query("select public.revoke_invitation($1) as ok", [id]);
        expect(again.rows[0].ok).toBe(false);
      });
      await expect(
        inRollback(db.client, async () => {
          const boss = await insertUser(db.client, "executive");
          await asUser(boss);
          await db.client.query("select public.invite_user('x@primeo.test', 'executive')");
        }),
      ).rejects.toThrow(/ne peut pas être attribué/);
      await expect(
        inRollback(db.client, async () => {
          const boss = await insertUser(db.client, "executive");
          await asUser(boss);
          await db.client.query("select public.invite_user('deux@primeo.test', 'observer')");
          await db.client.query("select public.invite_user('deux@primeo.test', 'observer')");
        }),
      ).rejects.toThrow(/duplicate key|unique/);
    });
  });

  describe("gestion des rôles", () => {
    it("le PDG accorde une permission à un rôle ; elle prend effet aussitôt et est auditée", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        const watcher = await insertUser(db.client, "observer");
        expect(await permissionsOf(watcher)).not.toContain("audit.read");
        await asUser(boss);
        await db.client.query("select public.set_role_permission('observer', 'audit.read', true)");
        await reset();
        expect(await permissionsOf(watcher)).toContain("audit.read");
        const { rows } = await db.client.query(
          "select actor_user_id, action, details from public.activity_logs where action = 'role_permissions.created' order by id desc limit 1",
        );
        expect(rows[0]).toMatchObject({ actor_user_id: boss });
        expect(rows[0].details.after).toMatchObject({ role: "observer", permission: "audit.read" });
      });
    });

    it("retire une permission", async () => {
      await inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        await asUser(boss);
        await db.client.query(
          "select public.set_role_permission('administrator', 'files.delete', false)",
        );
        await reset();
        const { rows } = await db.client.query(
          "select 1 from public.role_permissions where role = 'administrator' and permission = 'files.delete'",
        );
        expect(rows).toHaveLength(0);
      });
    });

    it.each([
      [
        "modifier le rôle executive",
        "select public.set_role_permission('executive', 'users.read', false)",
        /pas modifiables/,
      ],
      [
        "une permission inconnue",
        "select public.set_role_permission('observer', 'inconnue.permission', true)",
        /inconnue/,
      ],
    ])("refuse : %s", async (_label, sql, message) => {
      await expect(
        inRollback(db.client, async () => {
          const boss = await insertUser(db.client, "executive");
          await asUser(boss);
          await db.client.query(sql);
        }),
      ).rejects.toThrow(message);
    });

    it("refuse à un administrateur sans roles.manage de modifier les rôles", async () => {
      await expect(
        inRollback(db.client, async () => {
          const admin = await insertUser(db.client, "administrator");
          await asUser(admin);
          await db.client.query(
            "select public.set_role_permission('observer', 'files.delete', true)",
          );
        }),
      ).rejects.toThrow(/Permission requise : roles.manage/);
    });

    it("les fonctions de gestion sont refusées au rôle anonyme", async () => {
      await expect(
        inRollback(db.client, async () => {
          await db.client.query("set local role anon");
          await db.client.query(
            "select public.set_role_permission('observer', 'files.delete', true)",
          );
        }),
      ).rejects.toThrow(/permission denied/);
    });
  });
});
