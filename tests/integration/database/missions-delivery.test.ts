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
  "Missions — livrables, modèles, récurrence, fils de discussion, analytique",
  () => {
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
      const observer = await insertUser(db.client, "observer");
      const dep = await insertDepartment(db.client);
      const a = await insertAgent(db.client, dep, "director");
      const dep2 = await insertDepartment(db.client);
      const b = await insertAgent(db.client, dep2, "director");
      return { pdg, observer, dep, a, b };
    }
    const status = async (id: unknown) =>
      (await one("select status from public.missions where id = $1", [id])).status;
    const startedMission = async (agent: string) => {
      const { id } = await one(
        `select public.mission_create('Étude marché', 'D', 'O', 'high', $1::timestamptz, 'Rapport',
          '{}'::jsonb, $2::jsonb) as id`,
        [FUTURE, JSON.stringify([{ agentId: agent, role: "lead" }])],
      );
      await db.client.query("select public.mission_transition($1, 'in_progress')", [id]);
      return id;
    };

    it("livrable : la remise soumet la mission, l'approbation la valide", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        const { id } = await one(
          `select public.mission_deliverable_submit($1, 'report', 'Rapport T1', 'Contenu', null, $2) as id`,
          [mission, w.a],
        );
        expect(await status(mission)).toBe("awaiting_approval");
        expect(
          await one(
            "select version, status, author_agent_id from public.mission_deliverables where id = $1",
            [id],
          ),
        ).toMatchObject({ version: 1, status: "submitted", author_agent_id: w.a });
        await db.client.query("select public.mission_deliverable_review($1, 'approve')", [id]);
        expect(await status(mission)).toBe("validated");
        expect(
          (await one("select status from public.mission_deliverables where id = $1", [id])).status,
        ).toBe("approved");
        await refused(
          "select public.mission_deliverable_review($1, 'approve')",
          [id],
          /déjà été examiné/,
        );
      });
    });

    it("livrable : la reprise exige un motif, rouvre la mission et permet une version 2", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        const { id } = await one(
          `select public.mission_deliverable_submit($1, 'analysis', 'V1', 'Contenu') as id`,
          [mission],
        );
        await refused(
          "select public.mission_deliverable_review($1, 'revise')",
          [id],
          /ce qui doit être repris/,
        );
        await db.client.query(
          "select public.mission_deliverable_review($1, 'revise', 'Ajouter les chiffres')",
          [id],
        );
        expect(await status(mission)).toBe("in_progress");
        const v2 = await one(
          `select public.mission_deliverable_submit($1, 'analysis', 'V2', 'Contenu complet') as id`,
          [mission],
        );
        expect(
          (await one("select version from public.mission_deliverables where id = $1", [v2.id]))
            .version,
        ).toBe(2);
      });
    });

    it("livrable : valider ou rouvrir la mission par le cycle de vie met à jour le livrable en attente", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        const { id } = await one(
          "select public.mission_deliverable_submit($1, 'document', 'Note', 'Texte') as id",
          [mission],
        );
        await db.client.query("select public.mission_transition($1, 'in_progress', 'Compléter')", [
          mission,
        ]);
        expect(
          await one("select status, review_note from public.mission_deliverables where id = $1", [
            id,
          ]),
        ).toMatchObject({ status: "revision_requested", review_note: "Compléter" });
        const v2 = await one(
          "select public.mission_deliverable_submit($1, 'document', 'Note', 'Texte 2') as id",
          [mission],
        );
        await db.client.query("select public.mission_transition($1, 'validated')", [mission]);
        expect(
          (await one("select status from public.mission_deliverables where id = $1", [v2.id]))
            .status,
        ).toBe("approved");
      });
    });

    it("livrable : refus hors mission en cours, agent non assigné, type invalide, droits", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        await refused(
          "select public.mission_deliverable_submit($1, 'report', 'T', 'C', null, $2)",
          [mission, w.b],
          /pas assigné/,
        );
        await refused(
          "select public.mission_deliverable_submit($1, 'video', 'T', 'C')",
          [mission],
          /Type de livrable/,
        );
        await db.client.query("select public.mission_deliverable_submit($1, 'report', 'T', 'C')", [
          mission,
        ]);
        await refused(
          "select public.mission_deliverable_submit($1, 'report', 'T', 'C')",
          [mission],
          /mission en cours/,
        );
        await db.client.query("reset role");
        await as(w.observer);
        await refused(
          "select public.mission_deliverable_submit($1, 'report', 'T', 'C')",
          [mission],
          /Droit insuffisant/,
        );
      });
    });

    it("modèle : création depuis une mission, relance et catalogue par direction", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        const { id } = await one(
          "select public.mission_template_from_mission($1, 'Étude type') as id",
          [mission],
        );
        const tpl = await one("select * from public.mission_templates where id = $1", [id]);
        expect(tpl).toMatchObject({
          name: "Étude type",
          title: "Étude marché",
          department_id: w.dep,
          priority: "high",
          deliverable: "Rapport",
        });
        const launched = await one("select public.mission_template_launch($1) as id", [id]);
        const m = await one("select * from public.missions where id = $1", [launched.id]);
        expect(m).toMatchObject({ title: "Étude marché", status: "pending", priority: "high" });
        expect((m.metadata as { templateId: string }).templateId).toBe(id);
        expect(
          await rows(
            "select agent_id, role from public.mission_assignments where mission_id = $1",
            [launched.id],
          ),
        ).toEqual([{ agent_id: w.a, role: "lead" }]);

        await db.client.query("select public.mission_template_save($1, $2::jsonb)", [
          id,
          JSON.stringify({
            name: "Étude type v2",
            title: "Nouvelle étude",
            priority: "low",
            dueOffsetDays: 14,
            assignments: [],
          }),
        ]);
        expect(
          await one(
            "select name, title, due_offset_days from public.mission_templates where id = $1",
            [id],
          ),
        ).toMatchObject({
          name: "Étude type v2",
          title: "Nouvelle étude",
          due_offset_days: 14,
        });
        await refused(
          "select public.mission_template_save(null, $1::jsonb)",
          [JSON.stringify({ name: "", title: "x" })],
          /obligatoires/,
        );
        await refused(
          "select public.mission_template_save(null, $1::jsonb)",
          [
            JSON.stringify({
              name: "X",
              title: "x",
              assignments: [
                { agentId: w.a, role: "lead" },
                { agentId: w.b, role: "lead" },
              ],
            }),
          ],
          /seul responsable/,
        );
        await db.client.query("select public.mission_template_delete($1)", [id]);
        expect(
          await rows("select 1 from public.mission_templates where id = $1", [id]),
        ).toHaveLength(0);
      });
    });

    it("récurrence : calcul des échéances quotidienne, hebdomadaire et mensuelle", async () => {
      await inRollback(db.client, async () => {
        const next = async (f: string, wd: number | null, md: number | null, after: string) =>
          (
            await one(
              `select private.mission_schedule_next($1, $2::smallint, $3::smallint, '09:30', 'Europe/Paris', $4::timestamptz) as n`,
              [f, wd, md, after],
            )
          ).n as Date;
        // 2027-01-04 est un lundi.
        expect((await next("daily", null, null, "2027-01-04T10:00:00Z")).toISOString()).toBe(
          "2027-01-05T08:30:00.000Z",
        );
        expect((await next("daily", null, null, "2027-01-04T07:00:00Z")).toISOString()).toBe(
          "2027-01-04T08:30:00.000Z",
        );
        expect((await next("weekly", 5, null, "2027-01-04T10:00:00Z")).toISOString()).toBe(
          "2027-01-08T08:30:00.000Z",
        );
        expect((await next("monthly", null, 31, "2027-02-01T00:00:00Z")).toISOString()).toBe(
          "2027-02-28T08:30:00.000Z",
        );
        expect((await next("monthly", null, 15, "2027-01-20T00:00:00Z")).toISOString()).toBe(
          "2027-02-15T08:30:00.000Z",
        );
        // Heure d'été : 09:30 à Paris = 07:30 UTC fin mars.
        expect((await next("daily", null, null, "2027-04-01T00:00:00Z")).toISOString()).toBe(
          "2027-04-01T07:30:00.000Z",
        );
      });
    });

    it("récurrence : les échéances créent une mission héritée du modèle, puis se replanifient", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const { id: tpl } = await one(
          `select public.mission_template_save(null, $1::jsonb) as id`,
          [
            JSON.stringify({
              name: "Revue hebdo",
              title: "Revue des ventes",
              priority: "high",
              dueOffsetDays: 5,
              objective: "Suivre",
              assignments: [{ agentId: w.a, role: "lead" }],
            }),
          ],
        );
        const { id: sched } = await one(
          `select public.mission_schedule_save(null, $1::jsonb) as id`,
          [
            JSON.stringify({
              name: "Chaque lundi",
              templateId: tpl,
              frequency: "weekly",
              weekday: 1,
              runTime: "08:00",
            }),
          ],
        );
        const s = await one("select * from public.mission_schedules where id = $1", [sched]);
        expect(s).toMatchObject({
          frequency: "weekly",
          weekday: 1,
          cron_expression: "0 8 * * 1",
          is_enabled: true,
        });
        expect(new Date(s.next_run_at as string).getTime()).toBeGreaterThan(Date.now());

        expect((await one("select public.mission_schedules_run_due() as n")).n).toBe(0);
        await db.client.query("reset role");
        await db.client.query(
          "update public.mission_schedules set next_run_at = now() - interval '1 hour' where id = $1",
          [sched],
        );
        await as(w.pdg);
        expect((await one("select public.mission_schedules_run_due() as n")).n).toBe(1);

        const m = await one("select * from public.missions where metadata ->> 'scheduleId' = $1", [
          sched,
        ]);
        expect(m).toMatchObject({ priority: "high", objective: "Suivre", status: "pending" });
        expect(String(m.title)).toMatch(/^Revue des ventes — \d{2}\/\d{2}\/\d{4}$/);
        expect(new Date(m.due_at as string).getTime()).toBeGreaterThan(Date.now() + 4 * 86_400_000);
        expect(
          await rows("select 1 from public.mission_assignments where mission_id = $1", [m.id]),
        ).toHaveLength(1);
        const after = await one(
          "select next_run_at, occurrences, last_run_at from public.mission_schedules where id = $1",
          [sched],
        );
        expect(after.occurrences).toBe(1);
        expect(after.last_run_at).not.toBeNull();
        expect(new Date(after.next_run_at as string).getTime()).toBeGreaterThan(Date.now());
        // Une seconde exécution ne recrée rien.
        expect((await one("select public.mission_schedules_run_due() as n")).n).toBe(0);

        // Suspendue : aucune occurrence.
        await db.client.query("select public.mission_schedule_set_enabled($1, false)", [sched]);
        expect(
          (await one("select next_run_at from public.mission_schedules where id = $1", [sched]))
            .next_run_at,
        ).toBeNull();
        await db.client.query("select public.mission_schedule_set_enabled($1, true)", [sched]);
        expect(
          (await one("select next_run_at from public.mission_schedules where id = $1", [sched]))
            .next_run_at,
        ).not.toBeNull();
        await refused(
          "select public.mission_schedule_save(null, $1::jsonb)",
          [JSON.stringify({ name: "X", templateId: tpl, frequency: "weekly" })],
          /jour de la semaine/,
        );
        await db.client.query("select public.mission_schedule_delete($1)", [sched]);
        expect(
          await rows("select 1 from public.mission_schedules where id = $1", [sched]),
        ).toHaveLength(0);
      });
    });

    it("fils de discussion : commentaire, réponse, un seul niveau, auteur agent, suppression en cascade", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        const { id: root } = await one(
          "select public.mission_comment_add($1, 'Où en est-on ?') as id",
          [mission],
        );
        const { id: reply } = await one(
          "select public.mission_comment_add($1, 'Presque fini.', $2, $3) as id",
          [mission, root, w.a],
        );
        expect(
          await one(
            "select author_type, author_agent_id, parent_id from public.mission_comments where id = $1",
            [reply],
          ),
        ).toMatchObject({ author_type: "agent", author_agent_id: w.a, parent_id: root });
        await refused(
          "select public.mission_comment_add($1, 'x', $2)",
          [mission, reply],
          /ne s'imbriquent pas/,
        );
        await refused("select public.mission_comment_add($1, '   ')", [mission], /vide/);
        await refused(
          "select public.mission_comment_add($1, 'x', null, $2)",
          [mission, w.b],
          /pas assigné/,
        );
        await db.client.query("select public.mission_comment_delete($1)", [root]);
        expect(
          await rows("select 1 from public.mission_comments where mission_id = $1", [mission]),
        ).toHaveLength(0);
      });
    });

    it("analytique : statuts, directeurs, échéances respectées, délai moyen, retards, blocages", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const done = await startedMission(w.a);
        await db.client.query(
          "select public.mission_transition($1, 'awaiting_approval', null, 'ok')",
          [done],
        );
        await db.client.query("select public.mission_transition($1, 'validated')", [done]);
        await db.client.query("select public.mission_transition($1, 'completed')", [done]);
        const blocked = await startedMission(w.b);
        await db.client.query(
          "select public.mission_transition($1, 'blocked', 'En attente du client')",
          [blocked],
        );
        const late = await startedMission(w.a);
        await db.client.query("reset role");
        await db.client.query(
          "update public.missions set due_at = now() - interval '2 days' where id = $1",
          [late],
        );
        await db.client.query(
          "update public.missions set started_at = now() - interval '10 hours', completed_at = now() where id = $1",
          [done],
        );
        await as(w.pdg);

        const { r } = await one(
          "select public.mission_analytics(now() - interval '1 day', now() + interval '1 day', 'day') as r",
        );
        type Row = { id?: string; agentId?: string; created?: number; completed?: number };
        const a = r as {
          total: number;
          byStatus: Record<string, number>;
          blocked: number;
          late: number;
          lateMissions: Row[];
          blockedMissions: Row[];
          onTimeRate: number;
          avgProcessingHours: number;
          byDirector: Row[];
          byPeriod: Row[];
        };
        expect(a.total).toBe(3);
        expect(a.byStatus).toMatchObject({ completed: 1, blocked: 1, in_progress: 1 });
        expect(a.blocked).toBe(1);
        expect(a.late).toBe(1);
        expect(a.lateMissions[0]?.id).toBe(late);
        expect(a.blockedMissions[0]?.id).toBe(blocked);
        expect(a.onTimeRate).toBe(100);
        expect(Math.round(a.avgProcessingHours)).toBe(10);
        const byName = Object.fromEntries(a.byDirector.map((d) => [d.agentId, d]));
        expect(byName[w.a]).toMatchObject({ total: 2, completed: 1, late: 1 });
        expect(byName[w.b]).toMatchObject({ total: 1, blocked: 1 });
        expect(a.byPeriod.reduce((n, p) => n + (p.created ?? 0), 0)).toBe(3);
        expect(a.byPeriod.reduce((n, p) => n + (p.completed ?? 0), 0)).toBe(1);

        await refused(
          "select public.mission_analytics(now(), now() - interval '1 day')",
          [],
          /période est invalide/,
        );
        await refused(
          "select public.mission_analytics(now() - interval '1 day', now(), 'year')",
          [],
          /Granularité/,
        );
      });
    });

    it("lecture : sans le droit missions.read, rien n'est visible", async () => {
      await inRollback(db.client, async () => {
        const w = await world();
        await as(w.pdg);
        const mission = await startedMission(w.a);
        await db.client.query("select public.mission_deliverable_submit($1, 'report', 'T', 'C')", [
          mission,
        ]);
        await db.client.query("select public.mission_comment_add($1, 'salut')", [mission]);
        await db.client.query("reset role");
        const { id: nobody } = await one("select gen_random_uuid() as id");
        await db.client.query("set local role authenticated");
        await db.client.query("select set_config('request.jwt.claim.sub', $1, true)", [nobody]);
        for (const t of [
          "mission_deliverables",
          "mission_comments",
          "mission_templates",
          "mission_schedules",
        ]) {
          expect(await rows(`select 1 from public.${t}`)).toHaveLength(0);
        }
      });
    });
  },
);
