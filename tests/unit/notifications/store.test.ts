import {
  createExecutiveDirectory,
  createNotificationReader,
  createNotificationWriter,
  createUserClient,
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
  DatabaseError,
} from "@primeo/integrations/supabase";
import { describe, expect, it } from "vitest";
import { createPostgrestFetch } from "./postgrest-fetch";

const URL_BASE = "https://projet.supabase.co";
const ID_A = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const ID_B = "0b8d4e7a-2f0b-4c55-9a1e-6f1c2a8e3b7d";

function row(id: string, createdAt: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    type: "alert",
    severity: "warning",
    title: `Notification ${id.slice(0, 4)}`,
    body: null,
    link_path: "/approvals",
    entity_type: null,
    entity_id: null,
    read_at: null,
    created_at: createdAt,
    ...overrides,
  };
}

function reader(responses: Parameters<typeof createPostgrestFetch>[0]) {
  const fake = createPostgrestFetch(responses);
  const client = createUserClient({
    url: URL_BASE,
    publishableKey: "sb_publishable_test",
    accessToken: "jeton-utilisateur",
    fetch: fake.fetch,
  });
  return { reader: createNotificationReader(client), fake, client };
}

describe("curseur de pagination", () => {
  it("s'encode et se décode", () => {
    const cursor = encodeCursor("2026-12-03T20:00:00.123456+00:00", ID_A);
    expect(decodeCursor(cursor)).toEqual({
      createdAt: "2026-12-03T20:00:00.123456+00:00",
      id: ID_A,
    });
  });

  it.each([
    ["du texte quelconque", "pas-un-curseur"],
    [
      "une injection de filtre",
      Buffer.from(`2026-12-03T20:00:00Z)|${ID_A},id.gt.0`).toString("base64url"),
    ],
    [
      "un identifiant qui n'est pas un UUID",
      Buffer.from("2026-12-03T20:00:00Z|42").toString("base64url"),
    ],
    ["un horodatage invalide", Buffer.from(`hier|${ID_A}`).toString("base64url")],
    ["un champ en trop", Buffer.from(`2026-12-03T20:00:00Z|${ID_A}|x`).toString("base64url")],
  ])("refuse %s", (_label, cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(InvalidCursorError);
  });
});

describe("lecture des notifications (client utilisateur)", () => {
  it("demande les plus récentes d'abord, au nom de l'utilisateur, et traduit les lignes", async () => {
    const { reader: notifications, fake } = reader([
      {
        body: [row(ID_A, "2026-12-03T20:00:00+00:00", { body: "Détail", entity_type: "mission" })],
      },
    ]);
    const page = await notifications.list({ unreadOnly: false, limit: 20 });

    const request = fake.requests[0]!;
    expect(request.method).toBe("GET");
    expect(request.url.pathname).toBe("/rest/v1/notifications");
    expect(request.url.searchParams.get("order")).toBe("created_at.desc,id.desc");
    expect(request.url.searchParams.get("limit")).toBe("21");
    expect(request.url.searchParams.has("read_at")).toBe(false);
    expect(request.headers.authorization).toBe("Bearer jeton-utilisateur");
    expect(request.headers.apikey).toBe("sb_publishable_test");

    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toMatchObject({
      id: ID_A,
      linkPath: "/approvals",
      entityType: "mission",
      readAt: null,
      createdAt: "2026-12-03T20:00:00+00:00",
    });
  });

  it("filtre les non lues", async () => {
    const { reader: notifications, fake } = reader([{ body: [] }]);
    await notifications.list({ unreadOnly: true, limit: 5 });
    expect(fake.requests[0]!.url.searchParams.get("read_at")).toBe("is.null");
  });

  it("renvoie un curseur quand il reste des pages, et le réutilise", async () => {
    const rows = [
      row(ID_A, "2026-12-03T20:00:00+00:00"),
      row(ID_B, "2026-12-03T19:00:00+00:00"),
      row("11111111-1111-4111-8111-111111111111", "2026-12-03T18:00:00+00:00"),
    ];
    const { reader: notifications, fake } = reader([{ body: rows }, { body: [] }]);
    const first = await notifications.list({ unreadOnly: false, limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    expect(decodeCursor(first.nextCursor!)).toEqual({
      createdAt: "2026-12-03T19:00:00+00:00",
      id: ID_B,
    });

    await notifications.list({ unreadOnly: false, limit: 2, cursor: first.nextCursor! });
    expect(fake.requests[1]!.url.searchParams.get("or")).toBe(
      `(created_at.lt.2026-12-03T19:00:00+00:00,and(created_at.eq.2026-12-03T19:00:00+00:00,id.lt.${ID_B}))`,
    );
  });

  it("refuse un curseur forgé avant tout appel réseau", async () => {
    const { reader: notifications, fake } = reader([]);
    await expect(
      notifications.list({ unreadOnly: false, limit: 5, cursor: "Zm9yZ2Vk" }),
    ).rejects.toThrow(InvalidCursorError);
    expect(fake.requests).toHaveLength(0);
  });

  it("borne la taille de page", async () => {
    const { reader: notifications, fake } = reader([{ body: [] }]);
    await notifications.list({ unreadOnly: false, limit: 5000 });
    expect(fake.requests[0]!.url.searchParams.get("limit")).toBe("51");
  });

  it("compte les non lues sans rapatrier de lignes", async () => {
    const { reader: notifications, fake } = reader([{ headers: { "content-range": "0-0/7" } }]);
    expect(await notifications.countUnread()).toBe(7);
    const request = fake.requests[0]!;
    expect(request.method).toBe("HEAD");
    expect(request.url.searchParams.get("read_at")).toBe("is.null");
    expect(request.headers.prefer).toContain("count=exact");
  });

  it("marque lues uniquement les notifications non lues demandées", async () => {
    const { reader: notifications, fake } = reader([{ body: [{ id: ID_A }] }]);
    expect(await notifications.markRead([ID_A, ID_B], true)).toBe(1);
    const request = fake.requests[0]!;
    expect(request.method).toBe("PATCH");
    expect(request.url.searchParams.get("id")).toBe(`in.(${ID_A},${ID_B})`);
    expect(request.url.searchParams.get("read_at")).toBe("is.null");
    expect(request.body).toEqual({ read_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
  });

  it("marque non lues : read_at repasse à null", async () => {
    const { reader: notifications, fake } = reader([{ body: [{ id: ID_A }] }]);
    expect(await notifications.markRead([ID_A], false)).toBe(1);
    expect(fake.requests[0]!.body).toEqual({ read_at: null });
    expect(fake.requests[0]!.url.searchParams.get("read_at")).toBe("not.is.null");
  });

  it("marque toutes les non lues comme lues", async () => {
    const { reader: notifications, fake } = reader([{ body: [{ id: ID_A }, { id: ID_B }] }]);
    expect(await notifications.markAllRead()).toBe(2);
    expect(fake.requests[0]!.url.searchParams.get("read_at")).toBe("is.null");
  });

  it("transforme une erreur PostgREST en DatabaseError", async () => {
    const { reader: notifications } = reader([
      {
        status: 401,
        body: { code: "PGRST301", message: "JWT expired", details: null, hint: null },
      },
    ]);
    await expect(notifications.list({ unreadOnly: false, limit: 5 })).rejects.toBeInstanceOf(
      DatabaseError,
    );
  });
});

describe("création des notifications (client de service)", () => {
  it("enregistre en ignorant les doublons, avec une ligne par destinataire", async () => {
    const fake = createPostgrestFetch([{ status: 201, body: [{ id: ID_A }] }]);
    const { createServiceClient } = await import("@primeo/integrations/supabase");
    const writer = createNotificationWriter(
      createServiceClient({ url: URL_BASE, secretKey: "sb_secret_test", fetch: fake.fetch }),
    );
    const created = await writer.insertMany([
      {
        userId: ID_A,
        type: "alert",
        severity: "critical",
        title: "Alerte",
        linkPath: "/activity",
        dedupeKey: "erreur-1",
      },
      { userId: ID_B, type: "alert", severity: "critical", title: "Alerte", dedupeKey: "erreur-1" },
    ]);
    expect(created).toBe(1);

    const request = fake.requests[0]!;
    expect(request.method).toBe("POST");
    expect(request.url.searchParams.get("on_conflict")).toBe("user_id,dedupe_key");
    expect(request.headers.prefer).toContain("resolution=ignore-duplicates");
    expect(request.headers.authorization).toBe("Bearer sb_secret_test");
    expect(request.body).toEqual([
      {
        user_id: ID_A,
        type: "alert",
        severity: "critical",
        title: "Alerte",
        body: null,
        link_path: "/activity",
        entity_type: null,
        entity_id: null,
        dedupe_key: "erreur-1",
      },
      {
        user_id: ID_B,
        type: "alert",
        severity: "critical",
        title: "Alerte",
        body: null,
        link_path: null,
        entity_type: null,
        entity_id: null,
        dedupe_key: "erreur-1",
      },
    ]);
  });

  it("n'appelle pas le réseau s'il n'y a rien à enregistrer", async () => {
    const fake = createPostgrestFetch([]);
    const { createServiceClient } = await import("@primeo/integrations/supabase");
    const writer = createNotificationWriter(
      createServiceClient({ url: URL_BASE, secretKey: "sb_secret_test", fetch: fake.fetch }),
    );
    expect(await writer.insertMany([])).toBe(0);
    expect(fake.requests).toHaveLength(0);
  });

  it("liste les dirigeants actifs", async () => {
    const fake = createPostgrestFetch([{ body: [{ id: ID_A }, { id: ID_B }] }]);
    const { createServiceClient } = await import("@primeo/integrations/supabase");
    const directory = createExecutiveDirectory(
      createServiceClient({ url: URL_BASE, secretKey: "sb_secret_test", fetch: fake.fetch }),
    );
    expect(await directory.listExecutiveIds()).toEqual([ID_A, ID_B]);
    const params = fake.requests[0]!.url.searchParams;
    expect(params.get("role")).toBe("eq.executive");
    expect(params.get("is_active")).toBe("eq.true");
  });
});
