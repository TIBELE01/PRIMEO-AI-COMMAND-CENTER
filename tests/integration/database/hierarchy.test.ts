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

describe.skipIf(!TEST_DATABASE_URL)("Sous-agents — hiérarchie et cascade de missions", () => {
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

  /** Direction générale (DG), deux départements, deux sous-agents RH et un sous-agent Finance. */
  async function company() {
    const pdg = await insertUser(db.client, "executive");
    const depDg = await insertDepartment(db.client, "direction-generale");
    // La direction générale peut déjà exister (amorçage) : on s'appuie sur son directeur actif.
    const existing = await rows(
      `select a.id from public.agents a join public.departments d on d.id = a.department_id
       where d.slug = 'direction-generale' and a.kind = 'director' and a.status = 'active'`,
    ).catch(() => []);
    const dg = existing[0]?.id ?? (await insertAgent(db.client, depDg, "director"));
    const depRh = await insertDepartment(db.client);
    const depFin = await insertDepartment(db.client);
    const rh = await insertAgent(db.client, depRh, "director");
    const fin = await insertAgent(db.client, depFin, "director");
    const sub = async (director: unknown, dep: string) => {
      const id = await insertAgent(db.client, dep, "specialist");
      await db.client.query("update public.agents set supervisor_agent_id = $1 where id = $2", [
        director,
        id,
      ]);
      return id;
    };
    const rhSub1 = await sub(rh, depRh);
    const rhSub2 = await sub(rh, depRh);
    const finSub = await sub(fin, depFin);
    return { pdg, dg, rh, fin, rhSub1, rhSub2, finSub };
  }

  const strategic = async (w: Awaited<ReturnType<typeof company>>) => {
    await as(w.pdg);
    const id = (
      await one(
        `select public.mission_create('Plan de croissance', 'Objectif global', null, 'high', $1::timestamptz,
                null, '{}'::jsonb, $2::jsonb) as id`,
        [FUTURE, JSON.stringify([{ agentId: w.dg, role: "lead" }])],
      )
    ).id as string;
    return id;
  };

  it("le PDG confie ses missions stratégiques exclusivement au Directeur Général", async () => {
    await inRollback(db.client, async () => {
      const w = await company();
      await as(w.pdg);
      await refused(
        `select public.mission_create('Mission', 'Desc', null, 'normal', null, null, '{}'::jsonb, $1::jsonb)`,
        [JSON.stringify([{ agentId: w.rh, role: "lead" }])],
        /Directeur Général uniquement/,
      );
      const id = await strategic(w);
      const m = await one("select level, status from public.missions where id = $1", [id]);
      expect(m).toMatchObject({ level: 1, status: "pending" });
    });
  });

  it("un sous-agent est rattaché à un directeur de sa direction, jamais à un autre sous-agent", async () => {
    await inRollback(db.client, async () => {
      const w = await company();
      const depRh = (
        await one("select department_id as d from public.agents where id = $1", [w.rh])
      ).d;
      const other = await insertAgent(db.client, depRh as string, "specialist");
      await refused(
        "update public.agents set supervisor_agent_id = $1 where id = $2",
        [w.rhSub1, other],
        /rattaché à un directeur/,
      );
    });
  });

  it("cascade complète : DG → directeurs → sous-agents, puis remontée et consolidation", async () => {
    await inRollback(db.client, async () => {
      const w = await company();
      const root = await strategic(w);

      // Niveau 2 : le DG découpe pour les directeurs de département.
      const l2a = (
        await one(
          "select public.mission_delegate($1, $2, $3, 'Recrutement', 'Recruter 3 profils') as r",
          [w.dg, root, w.rh],
        )
      ).r as { missionId: string; level: number };
      const l2b = (
        await one("select public.mission_delegate($1, $2, $3, 'Budget') as r", [w.dg, root, w.fin])
      ).r as { missionId: string };
      expect(l2a.level).toBe(2);
      expect((await one("select status from public.missions where id = $1", [root])).status).toBe(
        "in_progress",
      );
      // Chaque délégation met le traitement du destinataire en file.
      const jobs = await rows(
        "select agent_id, mission_id from public.jobs where kind = 'orchestrate' order by created_at",
      );
      expect(jobs.map((j) => j.agent_id)).toEqual(expect.arrayContaining([w.rh, w.fin]));

      // Un directeur ne délègue pas à un directeur, ni à un sous-agent d'un autre.
      await refused(
        "select public.mission_delegate($1, $2, $3, 'Hors périmètre')",
        [w.rh, l2a.missionId, w.fin],
        /sous-agent du directeur/,
      );
      await refused(
        "select public.mission_delegate($1, $2, $3, 'Hors périmètre')",
        [w.rh, l2a.missionId, w.finSub],
        /sous-agent du directeur/,
      );
      // Et seul le responsable découpe sa mission.
      await refused(
        "select public.mission_delegate($1, $2, $3, 'Intrus')",
        [w.fin, l2a.missionId, w.finSub],
        /responsable/,
      );
      // Le DG ne saute pas la hiérarchie vers un sous-agent.
      await refused(
        "select public.mission_delegate($1, $2, $3, 'Saut de niveau')",
        [w.dg, root, w.rhSub1],
        /directeur de département/,
      );

      // Niveau 3 : le directeur RH confie des tâches à SES sous-agents.
      const t1 = (
        await one("select public.mission_delegate($1, $2, $3, 'Rédiger les offres') as r", [
          w.rh,
          l2a.missionId,
          w.rhSub1,
        ])
      ).r as { missionId: string; level: number };
      const t2 = (
        await one("select public.mission_delegate($1, $2, $3, 'Présélection') as r", [
          w.rh,
          l2a.missionId,
          w.rhSub2,
        ])
      ).r as { missionId: string };
      expect(t1.level).toBe(3);
      // Pas de niveau 4 : les sous-agents exécutent.
      await refused(
        "select public.mission_delegate($1, $2, $3, 'Trop profond')",
        [w.rhSub1, t1.missionId, w.rhSub2],
        /ne peut pas être découpée/,
      );

      const subs = (await one("select public.agent_subordinates($1) as r", [w.rh])).r as {
        items: { id: string; availability: string; openTasks: number }[];
      };
      expect(subs.items.map((s) => s.id).sort()).toEqual([w.rhSub1, w.rhSub2].sort());
      expect(subs.items.every((s) => s.availability === "busy" && s.openTasks === 1)).toBe(true);
      const dgSubs = (await one("select public.agent_subordinates($1) as r", [w.dg])).r as {
        items: { id: string }[];
      };
      expect(dgSubs.items.map((s) => s.id)).toEqual(expect.arrayContaining([w.rh, w.fin]));

      // Remontée : le sous-agent remet, son directeur valide.
      await refused(
        "select public.mission_submit_result($1, $2, 'Résultat remis par un intrus')",
        [w.rhSub2, t1.missionId],
        /responsable/,
      );
      await db.client.query(
        "select public.mission_submit_result($1, $2, 'Trois offres rédigées et publiées.', '{\"offres\":3}'::jsonb)",
        [w.rhSub1, t1.missionId],
      );
      expect(
        (await one("select status from public.missions where id = $1", [t1.missionId])).status,
      ).toBe("awaiting_approval");
      // Le directeur reçoit une demande de relecture.
      const reviewJob = await rows(
        "select 1 from public.jobs where kind = 'orchestrate' and agent_id = $1 and mission_id = $2 and idempotency_key like 'hier:review:%'",
        [w.rh, t1.missionId],
      );
      expect(reviewJob).toHaveLength(1);
      // Seul le directeur créateur valide.
      await refused(
        "select public.mission_review_result($1, $2, 'approve')",
        [w.fin, t1.missionId],
        /superviseur/,
      );
      await refused(
        "select public.mission_review_result($1, $2, 'revise')",
        [w.rh, t1.missionId],
        /ce qui doit être repris/,
      );
      await db.client.query(
        "select public.mission_review_result($1, $2, 'revise', 'Ajouter le salaire')",
        [w.rh, t1.missionId],
      );
      expect(
        (await one("select status from public.missions where id = $1", [t1.missionId])).status,
      ).toBe("in_progress");
      await db.client.query(
        "select public.mission_submit_result($1, $2, 'Offres rédigées avec salaire.')",
        [w.rhSub1, t1.missionId],
      );
      await db.client.query("select public.mission_review_result($1, $2, 'approve')", [
        w.rh,
        t1.missionId,
      ]);
      expect(
        await one("select status, progress from public.missions where id = $1", [t1.missionId]),
      ).toMatchObject({
        status: "completed",
        progress: 100,
      });

      // Le directeur ne peut pas remettre tant qu'il reste des tâches.
      await refused(
        "select public.mission_submit_result($1, $2, 'Consolidation prématurée du recrutement')",
        [w.rh, l2a.missionId],
        /ne sont pas terminées/,
      );
      expect(
        (await one("select progress from public.missions where id = $1", [l2a.missionId])).progress,
      ).toBe(50);

      await db.client.query(
        "select public.mission_submit_result($1, $2, 'Présélection de 12 candidats effectuée.')",
        [w.rhSub2, t2.missionId],
      );
      await db.client.query("select public.mission_review_result($1, $2, 'approve')", [
        w.rh,
        t2.missionId,
      ]);
      // Toutes les tâches faites : le directeur est relancé pour consolider.
      const consolidate = await rows(
        "select 1 from public.jobs where kind = 'orchestrate' and agent_id = $1 and idempotency_key like 'hier:consolidate:%'",
        [w.rh],
      );
      expect(consolidate).toHaveLength(1);
      await db.client.query(
        "select public.mission_submit_result($1, $2, 'Recrutement : 3 offres publiées, 12 candidats présélectionnés.')",
        [w.rh, l2a.missionId],
      );
      await db.client.query("select public.mission_review_result($1, $2, 'approve')", [
        w.dg,
        l2a.missionId,
      ]);

      // La finance termine à son tour (sans sous-agents : le directeur traite lui-même).
      await db.client.query(
        "select public.mission_submit_result($1, $2, 'Budget annuel établi et chiffré.')",
        [w.fin, l2b.missionId],
      );
      await db.client.query("select public.mission_review_result($1, $2, 'approve')", [
        w.dg,
        l2b.missionId,
      ]);

      // Le DG est relancé pour le rapport final ; il le remet au PDG (circuit de validation existant).
      expect(
        await rows(
          "select 1 from public.jobs where kind = 'orchestrate' and agent_id = $1 and idempotency_key like 'hier:consolidate:%'",
          [w.dg],
        ),
      ).toHaveLength(1);
      await refused(
        "select public.mission_review_result($1, $2, 'approve')",
        [w.dg, root],
        /validées par le PDG/,
      );
      await db.client.query(
        "select public.mission_submit_result($1, $2, 'Rapport final : recrutement et budget bouclés dans les délais.')",
        [w.dg, root],
      );
      expect((await one("select status from public.missions where id = $1", [root])).status).toBe(
        "awaiting_approval",
      );
      const notified = await rows(
        "select 1 from public.notifications where user_id = $1 and title = 'Rapport final du Directeur Général'",
        [w.pdg],
      );
      expect(notified.length).toBeGreaterThan(0);

      // Arbre complet de la mission (lecture PDG).
      await as(w.pdg);
      const tree = (await one("select public.mission_tree($1) as r", [root])).r as {
        items: { level: number }[];
      };
      expect(tree.items.map((i) => i.level).sort()).toEqual([1, 2, 2, 3, 3]);
      const chart = (await one("select public.org_chart() as r")).r as {
        generalDirectorId: string;
        items: { id: string; kind: string; completedTasks: number }[];
      };
      expect(chart.generalDirectorId).toBe(w.dg);
      expect(chart.items.find((i) => i.id === w.rhSub1)?.completedTasks).toBe(1);
      const tasks = (await one("select public.agent_tasks($1) as r", [w.rhSub1])).r as {
        items: { title: string; resultSummary: string; assignedBy: string }[];
      };
      expect(tasks.items[0]).toMatchObject({
        title: "Rédiger les offres",
        assignedBy: expect.any(String),
      });
    });
  });

  it("les nouveaux agents reçoivent automatiquement les droits de leur rôle", async () => {
    await inRollback(db.client, async () => {
      const w = await company();
      const granted = async (agent: unknown) =>
        (
          await rows(
            `select c.slug from public.agent_permissions p join public.capabilities c on c.id = p.capability_id
             where p.agent_id = $1 and c.slug like 'hierarchy.%' order by c.slug`,
            [agent],
          )
        ).map((r) => r.slug);
      expect(await granted(w.rh)).toEqual([
        "hierarchy.delegate",
        "hierarchy.inspect",
        "hierarchy.report",
        "hierarchy.review",
        "hierarchy.subordinates",
      ]);
      expect(await granted(w.rhSub1)).toEqual(["hierarchy.inspect", "hierarchy.report"]);
    });
  });
});
