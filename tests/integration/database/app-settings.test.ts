import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  inRollback,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("Configuration dynamique — garanties de la base", () => {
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
  const setting = (key: string, value: unknown) =>
    db.client.query("select public.set_app_setting($1, $2::jsonb)", [key, JSON.stringify(value)]);

  it("fournit le catalogue initial, avec une valeur par défaut valide pour chaque réglage", async () => {
    const { rows } = await db.client.query(
      "select key, category, value = default_value as is_default from public.app_settings order by key",
    );
    expect(rows.map((row) => row.category).sort()).toEqual([
      "feature_flag",
      "feature_flag",
      "feature_flag",
      "feature_flag",
      "preference",
      "preference",
      "schedule",
      "threshold",
      "threshold",
      "threshold",
      "threshold",
      "threshold",
    ]);
    expect(rows.every((row) => row.is_default)).toBe(true);
  });

  it("le PDG modifie un réglage ; la modification est enregistrée et auditée", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      await asUser(boss);
      await setting("feature.agent_execution", true);
      await db.client.query("reset role");
      const { rows } = await db.client.query(
        "select value, updated_by from public.app_settings where key = 'feature.agent_execution'",
      );
      expect(rows[0]).toEqual({ value: true, updated_by: boss });
      const log = await db.client.query(
        "select actor_user_id, details from public.activity_logs where action = 'app_settings.updated' order by id desc limit 1",
      );
      expect(log.rows[0].actor_user_id).toBe(boss);
      expect(log.rows[0].details).toMatchObject({
        ref: "feature.agent_execution",
        changes: { value: { old: false, new: true } },
      });
    });
  });

  it.each([
    ["un booléen reçoit un texte", "feature.agent_execution", "oui", /vrai\/faux/],
    [
      "un nombre hors bornes (trop grand)",
      "threshold.agent_budget_alert_percent",
      150,
      /au plus 100/,
    ],
    ["un nombre hors bornes (trop petit)", "threshold.error_alert_per_hour", 0, /au moins 1/],
    ["un entier reçoit un décimal", "threshold.approval_wait_hours", 1.5, /entier/],
    ["un nombre reçoit un texte", "threshold.error_alert_per_hour", "beaucoup", /nombre/],
    ["un texte trop long", "general.organization_name", "x".repeat(81), /trop long/],
    [
      "une plage sans jours",
      "schedule.agent_execution_window",
      { start: "07:00", end: "20:00", days: [], timeZone: "Europe/Paris" },
      /au moins un jour/,
    ],
    [
      "une plage au mauvais format",
      "schedule.agent_execution_window",
      { start: "7h", end: "20:00", days: [1], timeZone: "Europe/Paris" },
      /HH:MM/,
    ],
    [
      "une plage avec un jour invalide",
      "schedule.agent_execution_window",
      { start: "07:00", end: "20:00", days: [8], timeZone: "Europe/Paris" },
      /1 \(lundi\)/,
    ],
    [
      "une plage avec un fuseau inconnu",
      "schedule.agent_execution_window",
      { start: "07:00", end: "20:00", days: [1], timeZone: "Mars/Olympus" },
      /Fuseau/,
    ],
    [
      "une plage sans durée",
      "schedule.agent_execution_window",
      { start: "07:00", end: "07:00", days: [1], timeZone: "Europe/Paris" },
      /différer/,
    ],
  ])("refuse : %s", async (_label, key, value, message) => {
    await expect(
      inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        await asUser(boss);
        await setting(key, value);
      }),
    ).rejects.toThrow(message);
  });

  it("accepte une plage de nuit valide", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      await asUser(boss);
      await setting("schedule.agent_execution_window", {
        start: "22:00",
        end: "06:00",
        days: [1, 2, 3, 4, 5, 6, 7],
        timeZone: "UTC",
      });
    });
  });

  it("réinitialise un réglage à sa valeur par défaut", async () => {
    await inRollback(db.client, async () => {
      const boss = await insertUser(db.client, "executive");
      await asUser(boss);
      await setting("threshold.error_alert_per_hour", 5);
      await db.client.query("select public.reset_app_setting('threshold.error_alert_per_hour')");
      await db.client.query("reset role");
      const { rows } = await db.client.query(
        "select value from public.app_settings where key = 'threshold.error_alert_per_hour'",
      );
      expect(rows[0].value).toBe(20);
    });
  });

  it("refuse un réglage inconnu", async () => {
    await expect(
      inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        await asUser(boss);
        await setting("feature.inconnu", true);
      }),
    ).rejects.toThrow(/inconnu/);
  });

  it("un observateur lit la configuration mais ne peut pas la modifier", async () => {
    await expect(
      inRollback(db.client, async () => {
        const watcher = await insertUser(db.client, "observer");
        await asUser(watcher);
        const { rowCount } = await db.client.query("select * from public.app_settings");
        expect(rowCount).toBe(12);
        await setting("feature.agent_execution", true);
      }),
    ).rejects.toThrow(/Permission requise : settings.manage/);
  });

  it("une personne sans settings.read ne voit rien (permission retirée)", async () => {
    await inRollback(db.client, async () => {
      const watcher = await insertUser(db.client, "observer");
      await db.client.query(
        "delete from public.role_permissions where role = 'observer' and permission = 'settings.read'",
      );
      await asUser(watcher);
      const { rowCount } = await db.client.query("select * from public.app_settings");
      expect(rowCount).toBe(0);
    });
  });

  it("aucune écriture directe, et la définition d'un réglage est figée", async () => {
    await expect(
      inRollback(db.client, async () => {
        const boss = await insertUser(db.client, "executive");
        await asUser(boss);
        await db.client.query("update public.app_settings set value = 'true'");
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(
      inRollback(db.client, () =>
        db.client.query(
          "update public.app_settings set value_type = 'text' where key = 'feature.agent_execution'",
        ),
      ),
    ).rejects.toThrow(/pas modifiable/);
  });

  it("le rôle anonyme n'a aucun accès", async () => {
    await expect(
      inRollback(db.client, async () => {
        await db.client.query("set local role anon");
        await db.client.query("select * from public.app_settings");
      }),
    ).rejects.toThrow(/permission denied/);
  });
});
