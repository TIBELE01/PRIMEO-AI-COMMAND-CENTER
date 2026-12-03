import { InvalidCursorError, type NotificationReader } from "@primeo/integrations/supabase";
import { notificationListSchema, type Notification } from "@primeo/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, TEST_SUPABASE_URL } from "./test-auth";

const IDS = [
  "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10",
  "0b8d4e7a-2f0b-4c55-9a1e-6f1c2a8e3b7d",
  "11111111-1111-4111-8111-111111111111",
];

function notification(index: number, readAt: string | null = null): Notification {
  return {
    id: IDS[index]!,
    type: "alert",
    severity: "warning",
    title: `Notification ${index}`,
    body: null,
    linkPath: "/approvals",
    entityType: null,
    entityId: null,
    readAt,
    createdAt: `2026-12-03T2${index}:00:00+00:00`,
  };
}

/** Lecteur en mémoire : mêmes règles que la base (marquage lu / non lu, comptage). */
function memoryReader(initial: Notification[]) {
  const store = initial.map((item) => ({ ...item }));
  const calls: string[] = [];
  const reader: NotificationReader = {
    async list({ unreadOnly, limit, cursor }) {
      calls.push(`list:${unreadOnly}:${limit}:${cursor ?? ""}`);
      if (cursor === "invalide") throw new InvalidCursorError();
      const items = store.filter((item) => !unreadOnly || item.readAt === null).slice(0, limit);
      return { items, nextCursor: null };
    },
    async countUnread() {
      return store.filter((item) => item.readAt === null).length;
    },
    async markRead(ids, read) {
      calls.push(`mark:${read}:${ids.join(",")}`);
      let changed = 0;
      for (const item of store) {
        if (ids.includes(item.id) && (item.readAt === null) === read) {
          item.readAt = read ? "2026-12-04T00:00:00+00:00" : null;
          changed++;
        }
      }
      return changed;
    },
    async markAllRead() {
      calls.push("mark-all");
      let changed = 0;
      for (const item of store) {
        if (item.readAt === null) {
          item.readAt = "2026-12-04T00:00:00+00:00";
          changed++;
        }
      }
      return changed;
    },
  };
  return { reader, calls, store };
}

describe("API — notifications", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const memory = memoryReader([
    notification(0),
    notification(1),
    notification(2, "2026-12-03T10:00:00+00:00"),
  ]);
  const tokensSeen: string[] = [];

  async function headers() {
    return { authorization: `Bearer ${await auth.token()}` };
  }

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
        createNotificationReader: (accessToken) => {
          tokensSeen.push(accessToken);
          return memory.reader;
        },
      },
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ["GET", "/notifications"],
    ["GET", "/notifications/unread-count"],
    ["POST", "/notifications/mark-read"],
    ["POST", "/notifications/mark-unread"],
  ] as const)("%s %s exige une authentification", async (method, url) => {
    const response = await app.inject({ method, url });
    expect(response.statusCode).toBe(401);
  });

  it("liste les notifications avec le nombre de non lues, au nom de l'utilisateur", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/notifications",
      headers: await headers(),
    });
    expect(response.statusCode).toBe(200);
    const body = notificationListSchema.parse(response.json());
    expect(body.items).toHaveLength(3);
    expect(body.unreadCount).toBe(2);
    // Le jeton de l'utilisateur est transmis au lecteur : la RLS s'applique côté base.
    expect(tokensSeen.at(-1)).toMatch(/^eyJ/);
  });

  it("filtre les non lues et borne la page", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/notifications?filter=unread&limit=1",
      headers: await headers(),
    });
    const body = notificationListSchema.parse(response.json());
    expect(body.items.map((item) => item.id)).toEqual([IDS[0]]);
    expect(memory.calls).toContain("list:true:1:");
  });

  it.each([
    ["une limite hors bornes", "/notifications?limit=500"],
    ["un filtre inconnu", "/notifications?filter=archivees"],
  ])("refuse %s avec un 400 explicite", async (_label, url) => {
    const response = await app.inject({ method: "GET", url, headers: await headers() });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "validation_error",
      message: expect.any(String),
      requestId: expect.any(String),
      details: expect.arrayContaining([
        expect.objectContaining({ field: expect.any(String), message: expect.any(String) }),
      ]),
    });
  });

  it("refuse un curseur invalide avec un 400", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/notifications?cursor=invalide",
      headers: await headers(),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "validation_error",
      details: [{ field: "cursor" }],
    });
  });

  it("renvoie le nombre de non lues", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/notifications/unread-count",
      headers: await headers(),
    });
    expect(response.json()).toEqual({ unreadCount: 2 });
  });

  it("marque des notifications lues puis non lues, et renvoie le nouveau décompte", async () => {
    const read = await app.inject({
      method: "POST",
      url: "/notifications/mark-read",
      headers: await headers(),
      payload: { ids: [IDS[0]] },
    });
    expect(read.json()).toEqual({ updated: 1, unreadCount: 1 });

    const unread = await app.inject({
      method: "POST",
      url: "/notifications/mark-unread",
      headers: await headers(),
      payload: { ids: [IDS[0]] },
    });
    expect(unread.json()).toEqual({ updated: 1, unreadCount: 2 });
  });

  it("ne compte pas deux fois une notification déjà lue", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/notifications/mark-read",
      headers: await headers(),
      payload: { ids: [IDS[2]] },
    });
    expect(response.json().updated).toBe(0);
  });

  it("marque tout comme lu", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/notifications/mark-read",
      headers: await headers(),
      payload: { all: true },
    });
    expect(response.json()).toEqual({ updated: 2, unreadCount: 0 });
  });

  it.each([
    ["un corps vide", {}],
    ["des identifiants et « tout »", { ids: [IDS[0]], all: true }],
    ["un identifiant invalide", { ids: ["42"] }],
    ["plus de 100 identifiants", { ids: Array.from({ length: 101 }, () => IDS[0]) }],
  ])("refuse le marquage avec %s", async (_label, payload) => {
    const response = await app.inject({
      method: "POST",
      url: "/notifications/mark-read",
      headers: await headers(),
      payload,
    });
    expect(response.statusCode).toBe(400);
  });

  it("une panne de la base est une erreur 500 générique, sans détail", async () => {
    const failing = vi.fn(async () => {
      throw new Error("connexion refusée par 10.0.0.5 avec le mot de passe secret");
    });
    const appWithFailure = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: auth.verifyAccessToken,
        loadUserProfile: auth.loadUserProfile,
        createNotificationReader: () => ({ ...memory.reader, countUnread: failing }),
      },
    );
    const response = await appWithFailure.inject({
      method: "GET",
      url: "/notifications/unread-count",
      headers: await headers(),
    });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("10.0.0.5");
    expect(response.body).not.toContain("secret");
    await appWithFailure.close();
  });
});
