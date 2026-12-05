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

describe.skipIf(!TEST_DATABASE_URL)("Missions — modèle, cycle de vie, journal", () => {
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
  const rows = async (sql: string, params: unknown[] = []) =>
    (await db.client.query(sql, params)).rows as Record<string, unknown>[];
  const one = async (sql: string, params: unknown[] = []) => (await rows(sql, params))[0] ?? {};
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };
  const FUTURE = "2099-01-01T00:00:00Z";

  async function world() {
    const pdg = await insertUser(db.client, "executive");
    const admin = await insertUser(db.client, "administrator");
    const observer = await insertUser(db.client, "observer");
    const dep1 = await insertDepartment(db.client);
    const dep2 = await insertDepartment(db.client);
    const a = await insertAgent(db.client, dep1, "director");
    const b = await insertAgent(db.client, dep2, "director");
    return { pdg, admin, observer, a, b };
  }
  const status = async (id: unknown) =>
    (await one("select status from public.missions where id = $1", [id])).status;
  const events = async (id: unknown) =>
    rows(
      "select event_type, from_status, to_status, note, actor_user_id from public.mission_events where mission_id = $1 order by id",
      [id],
    );
  const create = async (assign: unknown[] = []) =>
    (
      await one(
        `select public.mission_create('Plan budgétaire', 'Description', 'Objectif', 'high', $1::timestamptz,
                'Un rapport de 5 pages', '{"client":"X"}'::jsonb, $2::jsonb) as id`,
        [FUTURE, JSON.stringify(assign)],
      )
    ).id;

  it("crée une mission complète en brouillon et journalise la création", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create();
      const m = await one("select * from public.missions where id = $1", [id]);
      expect(m).toMatchObject({
        title: "Plan budgétaire",
        objective: "Objectif",
        deliverable: "Un rapport de 5 pages",
        priority: "high",
        status: "draft",
        progress: 0,
        metadata: { client: "X" },
        created_by_user_id: w.pdg,
      });
      expect(String(m.reference)).toMatch(/^M-\d{4}-\d{6}$/);
      expect((await events(id)).map((e) => e.event_type)).toEqual(["created"]);
    });
  });

  it("créée avec des agents : passe en « pending », premier agent responsable par défaut", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a }, { agentId: w.b, role: "reviewer" }]);
      expect(await status(id)).toBe("pending");
      expect(
        await rows(
          "select agent_id, role from public.mission_assignments where mission_id = $1 order by role",
          [id],
        ),
      ).toEqual(
        expect.arrayContaining([
          { agent_id: w.a, role: "lead" },
          { agent_id: w.b, role: "reviewer" },
        ]),
      );
      expect((await events(id)).map((e) => e.event_type)).toEqual([
        "created",
        "assigned",
        "assigned",
        "ready",
      ]);
    });
  });

  it("parcourt tout le cycle : création → assignation → exécution → soumission → validation → clôture", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create();
      const go = (to: string, note: string | null = null, summary: string | null = null) =>
        db.client.query("select public.mission_transition($1, $2::public.mission_status, $3, $4)", [
          id,
          to,
          note,
          summary,
        ]);
      // Impossible de lancer sans directeur.
      await refused(
        "select public.mission_transition($1, 'pending')",
        [id],
        /au moins un directeur/,
      );
      await db.client.query("select public.mission_set_assignments($1, $2::jsonb)", [
        id,
        JSON.stringify([{ agentId: w.a, role: "lead" }]),
      ]);
      await go("pending");
      await go("in_progress");
      expect(await one("select started_at from public.missions where id = $1", [id])).toMatchObject(
        { started_at: expect.any(Date) },
      );
      // Soumettre exige un livrable remis.
      await refused(
        "select public.mission_transition($1, 'awaiting_approval')",
        [id],
        /livrable remis/,
      );
      await go("awaiting_approval", null, "Rapport remis, 5 pages.");
      const submitted = await one("select * from public.missions where id = $1", [id]);
      expect(submitted).toMatchObject({
        status: "awaiting_approval",
        result_summary: "Rapport remis, 5 pages.",
        submitted_at: expect.any(Date),
      });
      await go("validated");
      expect(await one("select * from public.missions where id = $1", [id])).toMatchObject({
        status: "validated",
        validated_by_user_id: w.pdg,
        completed_at: null,
      });
      await go("completed");
      expect(await one("select * from public.missions where id = $1", [id])).toMatchObject({
        status: "completed",
        progress: 100,
        completed_at: expect.any(Date),
      });
      expect((await events(id)).map((e) => e.event_type)).toEqual([
        "created",
        "assigned",
        "ready",
        "started",
        "submitted",
        "validated",
        "closed",
      ]);
      // Terminal : plus aucune transition ni modification.
      await refused(
        "select public.mission_transition($1, 'in_progress', 'x')",
        [id],
        /Transition impossible/,
      );
      await refused('select public.mission_update($1, \'{"title":"Autre"}\')', [id], /terminée/);
    });
  });

  it("refuse les transitions interdites et exige un motif là où il le faut", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a }]);
      await refused(
        "select public.mission_transition($1, 'validated')",
        [id],
        /Transition impossible/,
      );
      await refused(
        "select public.mission_transition($1, 'completed')",
        [id],
        /Transition impossible/,
      );
      await db.client.query("select public.mission_transition($1, 'in_progress')", [id]);
      await refused("select public.mission_transition($1, 'blocked')", [id], /motif/);
      await db.client.query(
        "select public.mission_transition($1, 'blocked', 'Attente du client')",
        [id],
      );
      await db.client.query("select public.mission_transition($1, 'in_progress')", [id]);
      await db.client.query(
        "select public.mission_transition($1, 'awaiting_approval', null, 'Livré')",
        [id],
      );
      // Rejet : retour en exécution avec motif obligatoire.
      await refused("select public.mission_transition($1, 'in_progress')", [id], /reprise|repris/);
      await db.client.query(
        "select public.mission_transition($1, 'in_progress', 'Chiffres à revoir')",
        [id],
      );
      expect(
        await one("select submitted_at, validated_at from public.missions where id = $1", [id]),
      ).toEqual({ submitted_at: null, validated_at: null });
      await refused("select public.mission_transition($1, 'cancelled')", [id], /motif/);
      await db.client.query("select public.mission_transition($1, 'cancelled', 'Abandon')", [id]);
      expect(
        await one("select completed_at from public.missions where id = $1", [id]),
      ).toMatchObject({
        completed_at: expect.any(Date),
      });
      const log = await events(id);
      expect(log.map((e) => e.event_type)).toEqual(
        expect.arrayContaining(["unblocked", "revision_requested", "status_changed"]),
      );
      expect(log.at(-1)).toMatchObject({
        from_status: "in_progress",
        to_status: "cancelled",
        note: "Abandon",
      });
      expect(log.every((e) => e.actor_user_id === w.pdg)).toBe(true);
    });
  });

  it("met à jour par patch (champs autorisés seulement), journalise et borne la progression", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a }]);
      await db.client.query(
        `select public.mission_update($1, '{"title":"Nouveau titre","priority":"critical","due_at":null,"progress":40}'::jsonb)`,
        [id],
      );
      expect(await one("select * from public.missions where id = $1", [id])).toMatchObject({
        title: "Nouveau titre",
        priority: "critical",
        due_at: null,
        progress: 40,
        objective: "Objectif",
      });
      expect((await events(id)).at(-1)).toMatchObject({
        event_type: "updated",
        note: "Modifié : due_at, priority, progress, title.",
      });
      await refused(
        `select public.mission_update($1, '{"status":"completed"}')`,
        [id],
        /non modifiable/,
      );
      await refused(`select public.mission_update($1, '{"progress":100}')`, [id], /0 et 99/);
      await refused(`select public.mission_update($1, '{"title":"  "}')`, [id], /titre/);
      await refused(
        `select public.mission_update($1, '{"due_at":"2000-01-01T00:00:00Z"}')`,
        [id],
        /futur/,
      );
      await refused(`select public.mission_update($1, '{}')`, [id], /Aucune modification/);
    });
  });

  it("réassigne : un seul responsable, au moins un agent, historique des changements", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a, role: "lead" }]);
      await db.client.query("select public.mission_set_assignments($1, $2::jsonb)", [
        id,
        JSON.stringify([
          { agentId: w.b, role: "lead" },
          { agentId: w.a, role: "contributor" },
        ]),
      ]);
      expect(
        await rows("select agent_id, role from public.mission_assignments where mission_id = $1", [
          id,
        ]),
      ).toEqual(
        expect.arrayContaining([
          { agent_id: w.b, role: "lead" },
          { agent_id: w.a, role: "contributor" },
        ]),
      );
      expect((await events(id)).map((e) => e.event_type)).toEqual(
        expect.arrayContaining(["assigned", "role_changed"]),
      );
      await db.client.query("select public.mission_set_assignments($1, $2::jsonb)", [
        id,
        JSON.stringify([{ agentId: w.b }]),
      ]);
      expect((await events(id)).at(-1)).toMatchObject({ event_type: "unassigned" });
      await refused("select public.mission_set_assignments($1, '[]')", [id], /au moins un agent/);
      await refused(
        "select public.mission_set_assignments($1, $2::jsonb)",
        [
          id,
          JSON.stringify([
            { agentId: w.a, role: "lead" },
            { agentId: w.b, role: "lead" },
          ]),
        ],
        /seul responsable/,
      );
      await refused(
        "select public.mission_set_assignments($1, $2::jsonb)",
        [id, JSON.stringify([{ agentId: w.a }, { agentId: w.a }])],
        /qu'une fois/,
      );
      await refused(
        "select public.mission_set_assignments($1, $2::jsonb)",
        [id, JSON.stringify([{ agentId: "99999999-9999-4999-8999-999999999999" }])],
        /introuvable ou inactif/,
      );
    });
  });

  it("commente à tout moment ; supprime seulement un brouillon ou une mission annulée", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a }]);
      await db.client.query("select public.mission_comment($1, 'Pensez au budget N+1')", [id]);
      expect((await events(id)).at(-1)).toMatchObject({
        event_type: "comment",
        note: "Pensez au budget N+1",
      });
      await refused("select public.mission_comment($1, '  ')", [id], /vide/);
      await refused("select public.mission_delete($1)", [id], /brouillon ou annulée/);
      await db.client.query(
        "select public.mission_transition($1, 'cancelled', 'Plus nécessaire')",
        [id],
      );
      await db.client.query("select public.mission_delete($1)", [id]);
      expect(await rows("select 1 from public.missions where id = $1", [id])).toEqual([]);
      expect(await rows("select 1 from public.mission_events where mission_id = $1", [id])).toEqual(
        [],
      );
      await refused("select public.mission_delete($1)", [id], /introuvable/);
    });
  });

  it("applique les permissions : lecture selon missions.read, écriture réservée à missions.manage", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a }]);
      await db.client.query("reset role");
      // L'administrateur lit (missions.read) mais n'écrit pas ; l'observateur ne voit rien.
      await as(w.admin);
      expect(await rows("select id from public.missions where id = $1", [id])).toHaveLength(1);
      expect(
        await rows("select 1 from public.mission_events where mission_id = $1", [id]),
      ).not.toHaveLength(0);
      await refused("select public.mission_comment($1, 'non')", [id], /Droit insuffisant/);
      await refused(
        "select public.mission_transition($1, 'in_progress')",
        [id],
        /Droit insuffisant/,
      );
      await refused(
        "update public.missions set title = 'x' where id = $1",
        [id],
        /permission denied/,
      );
      await db.client.query("reset role");
      await as(w.observer);
      expect(await rows("select id from public.missions where id = $1", [id])).toHaveLength(0);
      await refused("select public.mission_delete($1)", [id], /Droit insuffisant/);
      // Sans identité : aucune fonction.
      await db.client.query("reset role");
      await db.client.query("set local role anon");
      await refused("select public.mission_comment($1, 'x')", [id], /permission denied/);
    });
  });

  it("l'historique est en ajout seul et l'audit trace la mission", async () => {
    await inRollback(db.client, async () => {
      const w = await world();
      await as(w.pdg);
      const id = await create([{ agentId: w.a }]);
      await db.client.query("reset role");
      await as(w.pdg);
      await db.client.query("reset role");
      await refused("update public.mission_events set note = 'x' where mission_id = $1", [id], /./);
      await refused("delete from public.mission_events where mission_id = $1", [id], /./);
      await db.client
        .query("select public.mission_transition($1, 'cancelled', 'Abandon')", [id])
        .catch(() => {});
      const audit = await rows(
        "select action, actor_user_id from public.activity_logs where entity_type = 'missions' and entity_id = $1 order by id",
        [id],
      );
      expect(audit[0]).toMatchObject({ action: "missions.created", actor_user_id: w.pdg });
    });
  });
});
