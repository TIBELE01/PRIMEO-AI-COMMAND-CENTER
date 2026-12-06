import {
  createBuiltinToolRegistry,
  createMemoryToolJournal,
  evaluateToolPolicy,
  hostAllowed,
  type ToolGrant,
} from "@primeo/agent-system";
import { describe, expect, it } from "vitest";
import { AGENT_ID, fakeServices, toolCall } from "./runtime-fakes";

const registry = createBuiltinToolRegistry();
const ctx = () => {
  const { services, calls } = fakeServices({
    httpGet: async ({ url }) => ({
      status: 200,
      contentType: "text/plain",
      body: `lu ${url}`,
      truncated: false,
    }),
    sendNotification: async () => ({ recipients: 1 }),
  });
  return {
    calls,
    context: {
      agentId: AGENT_ID,
      missionId: null,
      conversationId: null,
      services,
      journal: createMemoryToolJournal(),
    },
  };
};
const grant = (capability: string, constraints?: Record<string, unknown>): ToolGrant => ({
  capability,
  authorizationLevel: 1,
  ...(constraints ? { constraints } : {}),
});

describe("périmètre d'outils : vérifié avant chaque exécution", () => {
  it("jeux de données : seuls ceux du périmètre sont lisibles", async () => {
    const { context } = ctx();
    const grants = [grant("database.query", { datasets: ["missions"] })];
    const denied = await registry.execute(
      toolCall("database_query", { dataset: "agents" }),
      grants,
      context,
    );
    expect(denied.status).toBe("denied");
    const ok = await registry.execute(
      toolCall("database_query", { dataset: "missions" }),
      grants,
      context,
    );
    expect(ok.status).toBe("ok");
  });

  it("priorité maximale des missions créées", async () => {
    const { context } = ctx();
    const grants = [grant("tasks.create", { maxPriority: "normal" })];
    const denied = await registry.execute(
      toolCall("create_task", { title: "Urgent", priority: "critical" }),
      grants,
      context,
    );
    expect(denied.status).toBe("denied");
    const ok = await registry.execute(
      toolCall("create_task", { title: "Normal", priority: "normal" }),
      grants,
      context,
    );
    // Dans le périmètre : la création reste soumise à validation (plancher de niveau 2).
    expect(ok.status).toBe("pending_approval");
  });

  it("nombre d'appels par exécution", async () => {
    const { context } = ctx();
    const grants = [grant("notifications.send", { maxCallsPerRun: 1 })];
    const counts = new Map<string, number>();
    const input = { title: "Alerte", body: "Corps du message" };
    const first = await registry.execute(toolCall("send_notification", input), grants, {
      ...context,
      callCounts: counts,
    });
    const second = await registry.execute(toolCall("send_notification", input), grants, {
      ...context,
      callCounts: counts,
    });
    expect(first.status).toBe("ok");
    expect(second.status).toBe("denied");
  });

  it("appel externe : refusé sans domaine autorisé, sans quoi borné aux domaines", async () => {
    const { context } = ctx();
    const none = await registry.execute(
      toolCall("http_fetch", { url: "https://api.exemple.fr/x" }),
      [grant("http.fetch")],
      context,
    );
    expect(none.status).toBe("denied");
    const grants = [grant("http.fetch", { allowedHosts: ["exemple.fr"] })];
    expect(
      (
        await registry.execute(
          toolCall("http_fetch", { url: "https://api.exemple.fr/x" }),
          grants,
          context,
        )
      ).status,
    ).toBe("ok");
    expect(
      (
        await registry.execute(
          toolCall("http_fetch", { url: "https://evil.com/x" }),
          grants,
          context,
        )
      ).status,
    ).toBe("denied");
    expect(
      (
        await registry.execute(
          toolCall("http_fetch", { url: "https://exemple.fr.evil.com/" }),
          grants,
          context,
        )
      ).status,
    ).toBe("denied");
    expect(
      (
        await registry.execute(
          toolCall("http_fetch", { url: "http://api.exemple.fr/" }),
          grants,
          context,
        )
      ).status,
    ).not.toBe("ok");
  });

  it("outil non accordé : refusé ; contraintes illisibles : bloqué par précaution", async () => {
    const { context } = ctx();
    expect(
      (
        await registry.execute(
          toolCall("send_notification", { title: "Alerte", body: "Corps" }),
          [],
          context,
        )
      ).status,
    ).toBe("denied");
    const broken = await registry.execute(
      toolCall("database_query", { dataset: "missions" }),
      [grant("database.query", { datasets: 42 })],
      context,
    );
    expect(broken.status).toBe("denied");
  });

  it("evaluateToolPolicy et hostAllowed", () => {
    expect(hostAllowed("api.exemple.fr", ["exemple.fr"])).toBe(true);
    expect(hostAllowed("exemple.fr", ["*.exemple.fr"])).toBe(true);
    expect(hostAllowed("autre.fr", ["exemple.fr"])).toBe(false);
    expect(evaluateToolPolicy({ name: "x", capability: "memory.save" }, {}, {}, 0).allowed).toBe(
      true,
    );
  });
});
