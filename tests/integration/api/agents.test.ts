import type { AccessStore, AgentStore } from "@primeo/integrations/supabase";
import { DatabaseError } from "@primeo/integrations/supabase";
import {
  slugifyAgentName,
  type Agent,
  type AgentTool,
  type Capability,
  type Objective,
} from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const DEPARTMENT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CAPABILITY_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UNKNOWN_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const capability: Capability = {
  id: CAPABILITY_ID,
  slug: "email.send",
  name: "Envoyer des e-mails",
  category: "Communication",
  description: "Rédige et envoie des e-mails.",
  defaultAuthorizationLevel: 2,
  isEnabled: true,
};

function memoryStore(): AgentStore {
  const agents = new Map<string, Agent>();
  const objectives = new Map<string, Objective>();
  const tools = new Map<string, AgentTool & { revoked: boolean }>();
  let counter = 0;
  const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
  const now = () => new Date().toISOString();

  return {
    async list() {
      return [...agents.values()].map(({ systemInstructions: _s, ...agent }) => {
        void _s;
        return {
          ...agent,
          indicators: {
            activeMissions: 0,
            completed30d: 0,
            failed30d: 0,
            costMonthUsd: 0,
            memoryEntries: 0,
            objectivesActive: [...objectives.values()].filter(
              (o) => o.agentId === agent.id && o.status === "active",
            ).length,
            lastActivityAt: null,
          },
        };
      });
    },
    async get(agentId) {
      return agents.get(agentId) ?? null;
    },
    async create(input) {
      const agent: Agent = {
        id: id(),
        slug: slugifyAgentName(input.displayName),
        kind: input.kind,
        status: input.status,
        displayName: input.displayName,
        title: input.title,
        personality: input.personality || null,
        systemInstructions: input.systemInstructions,
        responsibilities: input.responsibilities,
        departmentId: input.departmentId,
        departmentName: "Direction test",
        supervisorAgentId: input.supervisorAgentId ?? null,
        modelProvider: input.modelProvider,
        modelName: input.modelName,
        autonomyLevel: input.autonomyLevel,
        maxDelegationDepth: input.maxDelegationDepth,
        monthlyBudgetUsd: input.monthlyBudgetUsd ?? null,
        configVersion: 1,
        createdAt: now(),
        updatedAt: now(),
      };
      agents.set(agent.id, agent);
      for (const o of input.objectives) {
        const objective: Objective = {
          id: id(),
          agentId: agent.id,
          title: o.title,
          description: o.description ?? null,
          status: "active",
          periodStart: o.periodStart,
          periodEnd: o.periodEnd,
          createdAt: now(),
        };
        objectives.set(objective.id, objective);
      }
      for (const t of input.tools) {
        const toolId = id();
        tools.set(toolId, {
          id: toolId,
          agentId: agent.id,
          capability,
          authorizationLevel: t.authorizationLevel ?? 2,
          grantedAt: now(),
          expiresAt: null,
          revoked: false,
        });
      }
      return agent;
    },
    async update(agentId, patch) {
      const current = agents.get(agentId);
      if (!current) return null;
      if (current.status === "retired" && patch.status && patch.status !== "retired") {
        throw new DatabaseError({
          message: "Un agent retiré ne peut pas être réactivé : créez-en un nouveau.",
          code: "23514",
        });
      }
      const behavior = ["systemInstructions", "personality", "autonomyLevel", "modelName"] as const;
      const bumps = behavior.some((key) => key in patch && patch[key] !== current[key]);
      const next = {
        ...current,
        ...patch,
        configVersion: current.configVersion + (bumps ? 1 : 0),
      } as Agent;
      agents.set(agentId, next);
      return next;
    },
    async remove(agentId) {
      const agent = agents.get(agentId);
      if (!agent || !["draft", "retired"].includes(agent.status)) return false;
      return agents.delete(agentId);
    },
    async listObjectives(agentId) {
      return [...objectives.values()].filter((o) => o.agentId === agentId);
    },
    async addObjective(agentId, input) {
      const objective: Objective = {
        id: id(),
        agentId,
        title: input.title,
        description: input.description ?? null,
        status: input.status,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        createdAt: now(),
      };
      objectives.set(objective.id, objective);
      return objective;
    },
    async updateObjective(agentId, objectiveId, patch) {
      const current = objectives.get(objectiveId);
      if (!current || current.agentId !== agentId) return null;
      const next = { ...current, ...patch } as Objective;
      objectives.set(objectiveId, next);
      return next;
    },
    async removeObjective(agentId, objectiveId) {
      const current = objectives.get(objectiveId);
      return current?.agentId === agentId ? objectives.delete(objectiveId) : false;
    },
    async listTools(agentId) {
      return [...tools.values()].filter((t) => t.agentId === agentId && !t.revoked);
    },
    async grantTool(agentId, grant) {
      const duplicate = [...tools.values()].some(
        (t) => t.agentId === agentId && t.capability.id === grant.capabilityId && !t.revoked,
      );
      if (duplicate) {
        throw new DatabaseError({ message: "Outil déjà autorisé.", code: "23505" });
      }
      const tool = {
        id: id(),
        agentId,
        capability,
        authorizationLevel: grant.authorizationLevel ?? capability.defaultAuthorizationLevel,
        grantedAt: now(),
        expiresAt: null,
        revoked: false,
      };
      tools.set(tool.id, tool);
      return tool;
    },
    async revokeTool(agentId, permissionId) {
      const tool = tools.get(permissionId);
      if (!tool || tool.agentId !== agentId || tool.revoked) return false;
      tool.revoked = true;
      return true;
    },
    async listCapabilities() {
      return [capability];
    },
    async listDepartments() {
      return [{ id: DEPARTMENT_ID, slug: "test", name: "Direction test", description: null }];
    },
    async listMissions() {
      return [];
    },
    async listConversations() {
      return [];
    },
    async listActivity(_agentId, query) {
      const items = Array.from({ length: Math.min(query.limit, 2) }, (_, index) => ({
        id: index + 1,
        occurredAt: now(),
        action: "agent.test",
        outcome: "success",
        entityType: null,
        entityId: null,
      }));
      return { items, nextBefore: null };
    },
  };
}

const access = (executive: boolean): AccessStore =>
  ({
    async myPermissions() {
      return executive ? ["agents.read", "agents.manage"] : ["agents.read"];
    },
  }) as unknown as AccessStore;

const objective = {
  title: "Doubler le pipeline",
  periodStart: "2027-01-01",
  periodEnd: "2027-03-31",
};
const newDirector = {
  departmentId: DEPARTMENT_ID,
  displayName: "Léa Marchand",
  title: "Directrice commerciale IA",
  personality: "Directe, chaleureuse, orientée résultats.",
  systemInstructions: "Tu pilotes la direction commerciale de Primeo et rends compte au PDG.",
  responsibilities: ["Prospection", "Suivi du pipeline"],
  autonomyLevel: 2,
  objectives: [objective],
  tools: [{ capabilityId: CAPABILITY_ID }],
};

describe("API — agents IA", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const store = memoryStore();
  const as = async (userId: string) => ({ authorization: `Bearer ${await auth.token(userId)}` });
  const pdg = () => as(EXECUTIVE_ID);
  const observer = () => as(OBSERVER_ID);

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createAccessStore: (token) => access(decodeJwt(token).sub === EXECUTIVE_ID),
        createAgentStore: () => store,
      },
    );
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it.each([
    ["GET", "/agents"],
    ["POST", "/agents"],
    ["GET", `/agents/${UNKNOWN_ID}`],
    ["DELETE", `/agents/${UNKNOWN_ID}`],
  ] as const)("%s %s exige une authentification", async (method, url) => {
    expect((await app.inject({ method, url })).statusCode).toBe(401);
  });

  it("refuse l'écriture sans agents.manage mais autorise la lecture", async () => {
    const write = await app.inject({
      method: "POST",
      url: "/agents",
      headers: await observer(),
      payload: newDirector,
    });
    expect(write.statusCode).toBe(403);
    const read = await app.inject({ method: "GET", url: "/agents", headers: await observer() });
    expect(read.statusCode).toBe(200);
  });

  it("valide la création (nom, instructions trop courtes, objectif à l'envers)", async () => {
    const post = async (payload: unknown) =>
      app.inject({
        method: "POST",
        url: "/agents",
        headers: await pdg(),
        payload: payload as never,
      });
    expect((await post({ ...newDirector, displayName: "  " })).statusCode).toBe(400);
    expect((await post({ ...newDirector, systemInstructions: "court" })).statusCode).toBe(400);
    expect((await post({ ...newDirector, autonomyLevel: 4 })).statusCode).toBe(400);
    expect((await post({ ...newDirector, departmentId: "pas-un-uuid" })).statusCode).toBe(400);
  });

  let agentId = "";

  it("crée un directeur avec objectifs et outils, puis le liste avec ses indicateurs", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/agents",
      headers: await pdg(),
      payload: newDirector,
    });
    expect(created.statusCode).toBe(201);
    const agent = created.json();
    agentId = agent.id;
    expect(agent).toMatchObject({
      kind: "director",
      status: "active",
      displayName: "Léa Marchand",
      autonomyLevel: 2,
      configVersion: 1,
    });

    const list = await app.inject({ method: "GET", url: "/agents", headers: await observer() });
    const [summary] = list.json().items;
    expect(summary.indicators.objectivesActive).toBe(1);
    // La liste n'expose pas les instructions système (volumineuses).
    expect(summary).not.toHaveProperty("systemInstructions");

    const tools = await app.inject({
      method: "GET",
      url: `/agents/${agentId}/tools`,
      headers: await observer(),
    });
    expect(tools.json().items).toHaveLength(1);
  });

  it("modifie l'agent : la version change avec les instructions, pas avec le titre", async () => {
    const patch = async (payload: unknown) =>
      app.inject({
        method: "PATCH",
        url: `/agents/${agentId}`,
        headers: await pdg(),
        payload: payload as never,
      });
    const title = await patch({ title: "Directrice commerciale & partenariats" });
    expect(title.json().configVersion).toBe(1);
    const instructions = await patch({
      systemInstructions: "Tu pilotes les ventes et les partenariats, avec validation du PDG.",
    });
    expect(instructions.json().configVersion).toBe(2);
    expect((await patch({})).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/agents/${UNKNOWN_ID}`,
          headers: await pdg(),
          payload: { title: "x" },
        })
      ).statusCode,
    ).toBe(404);
  });

  it("gère les objectifs", async () => {
    const headers = await pdg();
    const added = await app.inject({
      method: "POST",
      url: `/agents/${agentId}/objectives`,
      headers,
      payload: { ...objective, title: "Réduire le cycle de vente" },
    });
    expect(added.statusCode).toBe(201);
    const objectiveId = added.json().id;
    const updated = await app.inject({
      method: "PATCH",
      url: `/agents/${agentId}/objectives/${objectiveId}`,
      headers,
      payload: { status: "achieved" },
    });
    expect(updated.json().status).toBe("achieved");
    const inverted = await app.inject({
      method: "POST",
      url: `/agents/${agentId}/objectives`,
      headers,
      payload: { ...objective, periodStart: "2027-06-01", periodEnd: "2027-01-01" },
    });
    expect(inverted.statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/agents/${agentId}/objectives/${objectiveId}`,
          headers,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/agents/${agentId}/objectives/${objectiveId}`,
          headers,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/agents/${UNKNOWN_ID}/objectives`,
          headers,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("autorise et révoque un outil, refuse le doublon", async () => {
    const headers = await pdg();
    const [existing] = (
      await app.inject({ method: "GET", url: `/agents/${agentId}/tools`, headers })
    ).json().items;
    const duplicate = await app.inject({
      method: "POST",
      url: `/agents/${agentId}/tools`,
      headers,
      payload: { capabilityId: CAPABILITY_ID },
    });
    expect(duplicate.statusCode).toBe(409);
    const revoke = await app.inject({
      method: "DELETE",
      url: `/agents/${agentId}/tools/${existing.id}`,
      headers,
    });
    expect(revoke.statusCode).toBe(204);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/agents/${agentId}/tools/${existing.id}`,
          headers,
        })
      ).statusCode,
    ).toBe(404);
    const regranted = await app.inject({
      method: "POST",
      url: `/agents/${agentId}/tools`,
      headers,
      payload: { capabilityId: CAPABILITY_ID, authorizationLevel: 3 },
    });
    expect(regranted.statusCode).toBe(201);
    expect(regranted.json().authorizationLevel).toBe(3);
  });

  it("expose directions, outils disponibles et activité", async () => {
    const headers = await observer();
    expect(
      (await app.inject({ method: "GET", url: "/agents/departments", headers })).json().items,
    ).toHaveLength(1);
    expect(
      (await app.inject({ method: "GET", url: "/agents/capabilities", headers })).json().items[0]
        .slug,
    ).toBe("email.send");
    const activity = await app.inject({
      method: "GET",
      url: `/agents/${agentId}/activity?limit=5`,
      headers,
    });
    expect(activity.json().items).toHaveLength(2);
    expect(
      (await app.inject({ method: "GET", url: `/agents/${agentId}/activity?limit=500`, headers }))
        .statusCode,
    ).toBe(400);
    for (const sub of ["missions", "conversations"]) {
      expect(
        (await app.inject({ method: "GET", url: `/agents/${agentId}/${sub}`, headers })).statusCode,
      ).toBe(200);
    }
  });

  it("ne supprime qu'un brouillon ou un agent retiré ; un retiré ne revient pas", async () => {
    const headers = await pdg();
    const del = () => app.inject({ method: "DELETE", url: `/agents/${agentId}`, headers });
    const active = await del();
    expect(active.statusCode).toBe(409);
    expect(active.json().message).toContain("retiré");

    const retire = await app.inject({
      method: "PATCH",
      url: `/agents/${agentId}`,
      headers,
      payload: { status: "retired" },
    });
    expect(retire.json().status).toBe("retired");
    const reactivate = await app.inject({
      method: "PATCH",
      url: `/agents/${agentId}`,
      headers,
      payload: { status: "active" },
    });
    expect(reactivate.statusCode).toBe(400);

    expect((await del()).statusCode).toBe(204);
    expect((await del()).statusCode).toBe(404);
    expect(
      (await app.inject({ method: "GET", url: `/agents/${agentId}`, headers })).statusCode,
    ).toBe(404);
  });

  it("slugifie les noms avec accents et caractères spéciaux", () => {
    expect(slugifyAgentName("  Léa Marchand — Ventes ! ")).toBe("lea-marchand-ventes");
    expect(slugifyAgentName("???")).toBe("agent");
  });
});
