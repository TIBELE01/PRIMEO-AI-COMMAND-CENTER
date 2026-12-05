import type { AccessStore, ConversationStore, WorkspaceStore } from "@primeo/integrations/supabase";
import type { ConversationFolder, ConversationSummary, MessageTemplate } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ID = "11111111-1111-4111-8111-111111111111";
const FOLDER_ID = "22222222-2222-4222-8222-222222222222";
const UNKNOWN = "99999999-9999-4999-8999-999999999999";

const folder: ConversationFolder = {
  id: FOLDER_ID,
  name: "Finance Q1",
  color: "green",
  position: 0,
  conversationCount: 2,
};
const template: MessageTemplate = {
  id: ID,
  title: "Hebdo",
  body: "Rapport {{semaine}}",
  category: "rapport",
  shortcut: "hebdo",
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
};
const conversation: ConversationSummary = {
  id: ID,
  kind: "direct",
  title: "Budget",
  titleSource: "manual",
  status: "open",
  missionId: null,
  lastMessageAt: null,
  createdAt: "2027-01-01T00:00:00.000Z",
  archivedAt: null,
  pinnedAt: "2027-01-02T00:00:00.000Z",
  folderId: FOLDER_ID,
  participants: [],
};

describe("API — espace de travail (recherche, dossiers, modèles, classement)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const env = parseApiEnv({
    NODE_ENV: "test",
    NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  });
  const calls: unknown[] = [];
  const pdg = async () => ({ authorization: `Bearer ${await auth.token(EXECUTIVE_ID)}` });
  const observer = async () => ({ authorization: `Bearer ${await auth.token(OBSERVER_ID)}` });

  const workspace = {
    async searchMessages(query: unknown) {
      calls.push({ search: query });
      return { items: [], total: 0 };
    },
    async listFolders() {
      return [folder];
    },
    async createFolder(input: unknown) {
      calls.push({ createFolder: input });
      return folder;
    },
    async updateFolder(id: string, change: unknown) {
      calls.push({ updateFolder: { id, change } });
      return folder;
    },
    async deleteFolder(id: string) {
      calls.push({ deleteFolder: id });
    },
    async listTemplates() {
      return [template];
    },
    async createTemplate(input: unknown) {
      calls.push({ createTemplate: input });
      return template;
    },
    async updateTemplate(id: string, change: unknown) {
      calls.push({ updateTemplate: { id, change } });
      return template;
    },
    async deleteTemplate(id: string) {
      calls.push({ deleteTemplate: id });
    },
  } as unknown as WorkspaceStore;

  const conversations = {
    async organize(id: string, change: unknown) {
      calls.push({ organize: { id, change } });
    },
    async summary() {
      return conversation;
    },
    async list(query: unknown) {
      calls.push({ list: query });
      return { items: [conversation], nextBefore: null };
    },
  } as unknown as ConversationStore;

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await buildApp(env, {
      verifyAccessToken: auth.verifyAccessToken,
      loadUserProfile: auth.loadUserProfile,
      createAccessStore: (token: string) =>
        ({
          async myPermissions() {
            return decodeJwt(token).sub === EXECUTIVE_ID
              ? ["agents.read", "agents.manage", "agents.invoke"]
              : ["agents.read"];
          },
        }) as unknown as AccessStore,
      createWorkspaceStore: () => workspace,
      createConversationStore: () => conversations,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it("recherche : filtres validés et transmis ; période inversée et type inconnu refusés", async () => {
    const headers = await pdg();
    const ok = await app.inject({
      method: "GET",
      url: `/messages/search?q=budget&agentId=${ID}&type=report&sort=oldest&from=2027-01-01T00:00:00Z&to=2027-02-01T00:00:00Z&limit=5&offset=10`,
      headers,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ items: [], total: 0 });
    expect(calls).toContainEqual({
      search: expect.objectContaining({
        q: "budget",
        agentId: ID,
        type: "report",
        sort: "oldest",
        limit: 5,
        offset: 10,
        status: "all",
      }),
    });
    for (const bad of [
      "type=autre",
      "q=a",
      "from=2027-02-01T00:00:00Z&to=2027-01-01T00:00:00Z",
      "limit=1000",
      "sort=hasard",
    ]) {
      expect(
        (await app.inject({ method: "GET", url: `/messages/search?${bad}`, headers })).statusCode,
      ).toBe(400);
    }
    expect((await app.inject({ method: "GET", url: "/messages/search" })).statusCode).toBe(401);
  });

  it("dossiers : lecture pour tous, écriture réservée au PDG, suppression sans corps", async () => {
    const headers = await pdg();
    expect(
      (await app.inject({ method: "GET", url: "/conversation-folders", headers })).json(),
    ).toEqual({
      items: [folder],
    });
    expect(
      (await app.inject({ method: "GET", url: "/conversation-folders", headers: await observer() }))
        .statusCode,
    ).toBe(200);
    const created = await app.inject({
      method: "POST",
      url: "/conversation-folders",
      headers,
      payload: { name: "  Finance Q1 " },
    });
    expect(created.statusCode).toBe(201);
    expect(calls).toContainEqual({ createFolder: { name: "Finance Q1", color: "blue" } });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/conversation-folders",
          headers,
          payload: { name: "", color: "rose" },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/conversation-folders",
          headers: await observer(),
          payload: { name: "X" },
        })
      ).statusCode,
    ).toBe(403);
    const patch = await app.inject({
      method: "PATCH",
      url: `/conversation-folders/${FOLDER_ID}`,
      headers,
      payload: { color: "red" },
    });
    expect(patch.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/conversation-folders/${FOLDER_ID}`,
          headers,
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
    const removed = await app.inject({
      method: "DELETE",
      url: `/conversation-folders/${FOLDER_ID}`,
      headers,
    });
    expect(removed.statusCode).toBe(204);
    expect(calls).toContainEqual({ deleteFolder: FOLDER_ID });
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/conversation-folders/${FOLDER_ID}`,
          headers: await observer(),
        })
      ).statusCode,
    ).toBe(403);
  });

  it("modèles : création (raccourci normalisé), modification, suppression ; raccourci invalide refusé", async () => {
    const headers = await pdg();
    expect(
      (await app.inject({ method: "GET", url: "/message-templates", headers })).json().items,
    ).toHaveLength(1);
    const created = await app.inject({
      method: "POST",
      url: "/message-templates",
      headers,
      payload: {
        title: "Hebdo",
        body: "Rapport {{semaine}}",
        category: "rapport",
        shortcut: " HEBDO ",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(calls).toContainEqual({
      createTemplate: {
        title: "Hebdo",
        body: "Rapport {{semaine}}",
        category: "rapport",
        shortcut: "hebdo",
      },
    });
    for (const payload of [
      { title: "T", body: "B", shortcut: "pas valide" },
      { title: "", body: "B" },
      { title: "T", body: "B", category: "inconnue" },
    ]) {
      expect(
        (await app.inject({ method: "POST", url: "/message-templates", headers, payload }))
          .statusCode,
      ).toBe(400);
    }
    const patch = await app.inject({
      method: "PATCH",
      url: `/message-templates/${ID}`,
      headers,
      payload: { shortcut: null },
    });
    expect(patch.statusCode).toBe(200);
    expect(calls).toContainEqual({ updateTemplate: { id: ID, change: { shortcut: null } } });
    expect(
      (await app.inject({ method: "DELETE", url: `/message-templates/${ID}`, headers })).statusCode,
    ).toBe(204);
    expect(
      (await app.inject({ method: "DELETE", url: `/message-templates/not-an-id`, headers }))
        .statusCode,
    ).toBe(400);
    expect(UNKNOWN).toBeTruthy();
  });

  it("classement : épingler, ranger, sortir du dossier ; corps vide refusé ; liste filtrée par dossier / épinglées", async () => {
    const headers = await pdg();
    const put = (payload: object) =>
      app.inject({ method: "PUT", url: `/conversations/${ID}/organization`, headers, payload });
    expect((await put({ pinned: true, folderId: FOLDER_ID })).statusCode).toBe(200);
    expect(calls).toContainEqual({
      organize: { id: ID, change: { pinned: true, folderId: FOLDER_ID } },
    });
    expect((await put({ folderId: null })).statusCode).toBe(200);
    expect(calls).toContainEqual({ organize: { id: ID, change: { folderId: null } } });
    expect((await put({})).statusCode).toBe(400);
    expect((await put({ folderId: "x" })).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/conversations/${ID}/organization`,
          headers: await observer(),
          payload: { pinned: true },
        })
      ).statusCode,
    ).toBe(403);

    const list = await app.inject({
      method: "GET",
      url: `/conversations?pinned=true&folderId=${FOLDER_ID}`,
      headers,
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().items[0]).toMatchObject({
      pinnedAt: expect.any(String),
      folderId: FOLDER_ID,
    });
    expect(calls).toContainEqual({
      list: expect.objectContaining({ pinned: true, folderId: FOLDER_ID }),
    });
  });
});
