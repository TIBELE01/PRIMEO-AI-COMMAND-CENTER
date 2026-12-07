import { createServer, type Server } from "node:http";
import { createN8nClient } from "@primeo/integrations/n8n";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Essai RÉEL contre une instance n8n où le workflow pilote est importé et publié
 * (`integrations/n8n/primeo-notifier-equipe.workflow.json`). Ignoré sans `N8N_LIVE_URL`.
 *
 *   N8N_LIVE_URL=http://127.0.0.1:5678 N8N_LIVE_SECRET=<secret> N8N_LIVE_SINK_PORT=5999 pnpm exec vitest run tests/integration/n8n-live.test.ts
 *
 * n8n doit avoir PRIMEO_WEBHOOK_SECRET (= N8N_LIVE_SECRET) et PRIMEO_NOTIFY_WEBHOOK_URL
 * (= http://127.0.0.1:<N8N_LIVE_SINK_PORT>/notify) dans son environnement.
 */
const URL_ = process.env.N8N_LIVE_URL;
const SECRET = process.env.N8N_LIVE_SECRET ?? "";
const SINK_PORT = Number(process.env.N8N_LIVE_SINK_PORT ?? 0);

describe.skipIf(!URL_)("n8n réel — workflow pilote « Notifier l'équipe »", () => {
  const received: unknown[] = [];
  let sink: Server | null = null;
  const call = (secret: string, input: Record<string, unknown>) =>
    createN8nClient({ baseUrl: URL_!, signingSecret: secret }).trigger({
      path: "primeo/notifier-equipe",
      runId: "11111111-1111-4111-8111-111111111111",
      workflow: "notifier-equipe",
      input,
      callbackUrl: null,
      timeoutMs: 30_000,
    });

  beforeAll(async () => {
    if (!SINK_PORT) return;
    sink = createServer((request, response) => {
      let data = "";
      request.on("data", (chunk) => (data += chunk));
      request.on("end", () => {
        received.push(JSON.parse(data));
        response.writeHead(200).end("ok");
      });
    });
    await new Promise<void>((resolve) => sink!.listen(SINK_PORT, "127.0.0.1", resolve));
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => (sink ? sink.close(() => resolve()) : resolve()));
  });

  it("refuse une signature fausse (401, définitif)", async () => {
    await expect(call("mauvais-secret-".repeat(4), { message: "x" })).rejects.toMatchObject({
      retryable: false,
    });
  });

  it("rend un échec métier clair quand le message manque", async () => {
    const result = await call(SECRET, {});
    expect(result).toMatchObject({ kind: "final", status: "failed" });
    expect((result as { error: string }).error).toMatch(/message/);
  });

  it.skipIf(!SINK_PORT)("envoie la notification et rend le résultat", async () => {
    const result = await call(SECRET, { message: "Point budget à 10 h", urgent: true });
    expect(result).toMatchObject({ kind: "final", status: "succeeded" });
    expect((result as { output: { delivered: boolean } }).output.delivered).toBe(true);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ text: "🚨 [Primeo] Point budget à 10 h" });
  });
});
