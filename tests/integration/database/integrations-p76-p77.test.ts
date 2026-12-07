/* eslint-disable @typescript-eslint/no-explicit-any -- résultats JSON de fonctions SQL, vérifiés par les assertions */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  insertAgent,
  insertDepartment,
  insertUser,
  TEST_DATABASE_URL,
  type TestDatabase,
} from "./test-database";

describe.skipIf(!TEST_DATABASE_URL)("P76–P77 — workflows n8n et serveurs MCP", () => {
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
  const asWorker = async () => {
    await db.client.query("set local role service_role");
    await db.client.query("select set_config('request.jwt.claim.sub', '', true)");
    await db.client.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  };
  const reset = async () => {
    await db.client.query("reset role");
    await db.client.query("select set_config('request.jwt.claim.role', '', true)");
  };
  const rows = async (sql: string, params: unknown[] = []) =>
    (await db.client.query(sql, params)).rows as Record<string, any>[];
  const val = async (sql: string, params: unknown[] = []) =>
    Object.values((await rows(sql, params))[0] ?? {})[0];
  const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
    await db.client.query("savepoint refus");
    await expect(db.client.query(sql, params)).rejects.toThrow(pattern);
    await db.client.query("rollback to savepoint refus");
  };
  const inTx = async (fn: () => Promise<void>) => {
    await db.client.query("begin");
    try {
      await fn();
    } finally {
      await db.client.query("rollback");
    }
  };

  const WORKFLOW = {
    slug: "notifier-equipe",
    name: "Notifier l'équipe",
    description: "Envoie un message à l'équipe via n8n.",
    webhookPath: "primeo/notifier-equipe",
    inputFields: [
      { name: "message", type: "string", required: true },
      { name: "urgent", type: "boolean" },
    ],
    timeoutSeconds: 60,
  };

  async function world() {
    const boss = await insertUser(db.client, "executive");
    const observer = await insertUser(db.client, "observer");
    const department = await insertDepartment(db.client);
    const agent = await insertAgent(db.client, department, "director");
    return { boss, observer, agent };
  }

  it("le catalogue est réservé au PDG, et un identifiant en double est refusé", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.observer);
      await refused(
        "select public.workflow_definition_save(null, $1::jsonb)",
        [JSON.stringify(WORKFLOW)],
        /droit|permission|autoris/i,
      );
      await reset();
      await as(w.boss);
      const id = await val("select public.workflow_definition_save(null, $1::jsonb)", [
        JSON.stringify(WORKFLOW),
      ]);
      expect(id).toBeTruthy();
      await refused(
        "select public.workflow_definition_save(null, $1::jsonb)",
        [JSON.stringify(WORKFLOW)],
        /déjà cet identifiant/,
      );
      await refused(
        "select public.workflow_definition_save(null, $1::jsonb)",
        [JSON.stringify({ ...WORKFLOW, slug: "autre", webhookPath: "../secret" })],
        /invalide/,
      );
      await refused(
        "select public.workflow_definition_save(null, $1::jsonb)",
        [
          JSON.stringify({
            ...WORKFLOW,
            slug: "autre",
            inputFields: [{ name: "1mauvais", type: "string" }],
          }),
        ],
        /nom/,
      );
      const catalog = await val("select public.workflow_catalog(true)");
      expect(catalog.items).toHaveLength(1);
      expect(catalog.items[0].webhookPath).toBe("primeo/notifier-equipe");
    });
  });

  it("une demande d'agent valide les champs, met un traitement en file et se limite à 30 par heure", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      await db.client.query("select public.workflow_definition_save(null, $1::jsonb)", [
        JSON.stringify(WORKFLOW),
      ]);
      await reset();
      await asWorker();
      await refused(
        "select public.workflow_run_start('notifier-equipe', '{}'::jsonb, $1, null)",
        [w.agent],
        /obligatoire manquant : message/,
      );
      await refused(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": 3}'::jsonb, $1, null)",
        [w.agent],
        /doit être de type string/,
      );
      await refused(
        "select public.workflow_run_start('inconnu', '{}'::jsonb, $1, null)",
        [w.agent],
        /introuvable/,
      );
      const started = await val(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"Bonjour\"}'::jsonb, $1, null)",
        [w.agent],
      );
      expect(started.status).toBe("queued");
      const job = (
        await rows("select kind, payload, status from public.jobs where payload->>'runId' = $1", [
          started.runId,
        ])
      )[0]!;
      expect(job.kind).toBe("workflow_run");
      expect(job.status).toBe("queued");
      // Limite horaire : 29 demandes de plus passent, la 31e est refusée.
      for (let i = 0; i < 29; i += 1) {
        await db.client.query(
          "select public.workflow_run_start('notifier-equipe', '{\"message\": \"x\"}'::jsonb, $1, null)",
          [w.agent],
        );
      }
      await refused(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"x\"}'::jsonb, $1, null)",
        [w.agent],
        /Trop de workflows/,
      );
    });
  });

  it("le moteur déroule begin → attente de rappel → fin, et la fin est idempotente", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      await db.client.query("select public.workflow_definition_save(null, $1::jsonb)", [
        JSON.stringify(WORKFLOW),
      ]);
      await reset();
      await asWorker();
      const { runId } = await val(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"Salut\"}'::jsonb, $1, null)",
        [w.agent],
      );
      const begin = await val("select public.workflow_run_begin($1)", [runId]);
      expect(begin.skip).toBe(false);
      expect(begin.webhookPath).toBe("primeo/notifier-equipe");
      expect(begin.attempts).toBe(1);
      expect(begin.input.message).toBe("Salut");
      const waiting = await val("select public.workflow_run_finish($1, 'waiting', null, null)", [
        runId,
      ]);
      expect(waiting.status).toBe("running");
      expect((await val("select public.workflow_run_get($1)", [runId])).awaitingCallback).toBe(
        true,
      );
      const done = await val(
        "select public.workflow_run_finish($1, 'succeeded', '{\"sent\": 3}'::jsonb, null)",
        [runId],
      );
      expect(done.applied).toBe(true);
      const run = await val("select public.workflow_run_get($1)", [runId]);
      expect(run.status).toBe("succeeded");
      expect(run.output.sent).toBe(3);
      expect(run.awaitingCallback).toBe(false);
      const again = await val("select public.workflow_run_finish($1, 'failed', null, 'tardif')", [
        runId,
      ]);
      expect(again.applied).toBe(false);
      expect((await val("select public.workflow_run_begin($1)", [runId])).skip).toBe(true);
      await reset();
      const logs = await rows(
        "select action from public.activity_logs where entity_id = $1 order by occurred_at",
        [runId],
      );
      expect(logs.map((l) => l.action)).toEqual(
        expect.arrayContaining(["workflow.requested", "workflow.succeeded"]),
      );
    });
  });

  it("un échec notifie le PDG ; l'annulation arrête aussi le traitement en file", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      await db.client.query("select public.workflow_definition_save(null, $1::jsonb)", [
        JSON.stringify(WORKFLOW),
      ]);
      await reset();
      await asWorker();
      const a = await val(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"1\"}'::jsonb, $1, null)",
        [w.agent],
      );
      await db.client.query("select public.workflow_run_begin($1)", [a.runId]);
      await db.client.query(
        "select public.workflow_run_finish($1, 'failed', null, 'n8n a répondu 500.')",
        [a.runId],
      );
      const b = await val(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"2\"}'::jsonb, $1, null)",
        [w.agent],
      );
      await reset();
      const notifs = await rows(
        "select title from public.notifications where user_id = $1 and title = 'Workflow en échec'",
        [w.boss],
      );
      expect(notifs).toHaveLength(1);
      await as(w.boss);
      await db.client.query("select public.workflow_run_cancel($1)", [b.runId]);
      await refused("select public.workflow_run_cancel($1)", [b.runId], /déjà terminée/);
      const list = await val(
        'select public.workflow_runs_list(\'{"status": "cancelled"}\'::jsonb)',
      );
      expect(list.total).toBe(1);
      await reset();
      expect(
        await val("select status from public.jobs where payload->>'runId' = $1", [b.runId]),
      ).toBe("cancelled");
    });
  });

  it("un workflow avec historique est désactivé au lieu d'être supprimé", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const id = await val("select public.workflow_definition_save(null, $1::jsonb)", [
        JSON.stringify(WORKFLOW),
      ]);
      await reset();
      await asWorker();
      await db.client.query(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"1\"}'::jsonb, $1, null)",
        [w.agent],
      );
      await reset();
      await as(w.boss);
      await db.client.query("select public.workflow_definition_delete($1)", [id]);
      const all = await val("select public.workflow_catalog(false)");
      expect(all.items[0].isEnabled).toBe(false);
      await reset();
      await asWorker();
      await refused(
        "select public.workflow_run_start('notifier-equipe', '{\"message\": \"1\"}'::jsonb, $1, null)",
        [w.agent],
        /désactivé/,
      );
    });
  });

  it("MCP : HTTPS seulement, outils de lecture inclus dans la liste blanche, jamais d'accès direct aux fonctions du moteur", async () => {
    await inTx(async () => {
      const w = await world();
      await as(w.boss);
      const server = {
        slug: "docs-externes",
        name: "Documentation externe",
        url: "https://mcp.exemple.fr/api",
        secretName: "docs_token",
        allowedTools: ["creer_fiche"],
        readTools: ["rechercher"],
      };
      await refused(
        "select public.mcp_server_save(null, $1::jsonb)",
        [JSON.stringify({ ...server, url: "http://mcp.exemple.fr/api" })],
        /invalide/,
      );
      const id = await val("select public.mcp_server_save(null, $1::jsonb)", [
        JSON.stringify(server),
      ]);
      const list = await val("select public.mcp_servers_list()");
      expect(list.items[0].allowedTools).toEqual(["creer_fiche", "rechercher"]);
      expect(list.items[0].readTools).toEqual(["rechercher"]);
      expect(list.items[0].hasSecret).toBe(true);
      // Aucun secret ni valeur de jeton dans la réponse.
      expect(JSON.stringify(list)).not.toMatch(/token_value|ciphertext/);
      await refused(
        "select public.mcp_server_record_check($1, true, null, '[]'::jsonb)",
        [id],
        /Réservé|permission denied/i,
      );
      await reset();
      await asWorker();
      const resolved = await val("select public.mcp_server_resolve('docs-externes')");
      expect(resolved.url).toBe("https://mcp.exemple.fr/api");
      await db.client.query("select public.mcp_server_record_check($1, true, null, $2::jsonb)", [
        id,
        JSON.stringify([{ name: "rechercher", description: "Cherche." }]),
      ]);
      await db.client.query("select public.mcp_server_record_check($1, false, 'HTTP 500', null)", [
        id,
      ]);
      await reset();
      await as(w.boss);
      const after = (await val("select public.mcp_servers_list()")).items[0];
      expect(after.lastStatus).toBe("error");
      expect(after.lastError).toBe("HTTP 500");
      expect(after.tools).toHaveLength(1); // le cache de la dernière découverte réussie est conservé
    });
  });

  it("les capacités d'intégration existent avec leurs plafonds, sans octroi automatique", async () => {
    const caps = await rows(
      `select c.slug, c.default_authorization_level as level, t.max_per_hour
         from public.capabilities c join public.tool_limits t on t.capability = c.slug
        where c.slug in ('workflows.read','workflows.result','workflows.run','zoho.read','zoho.invoices',
                         'zoho.write','mcp.discover','mcp.read','mcp.act')
        order by c.slug`,
    );
    expect(caps.map((c) => c.slug)).toEqual([
      "mcp.act",
      "mcp.discover",
      "mcp.read",
      "workflows.read",
      "workflows.result",
      "workflows.run",
      "zoho.invoices",
      "zoho.read",
      "zoho.write",
    ]);
    expect(
      caps
        .filter((c) => ["workflows.run", "zoho.write", "mcp.act"].includes(c.slug))
        .every((c) => c.level === 2),
    ).toBe(true);
    const granted = await val(
      "select count(*) from public.agent_permissions p join public.capabilities c on c.id = p.capability_id where c.slug in ('workflows.run','zoho.write','mcp.act')",
    );
    expect(Number(granted)).toBe(0);
  });
});
