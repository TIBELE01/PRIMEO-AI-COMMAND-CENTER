import type { AccessStore, AppSettingsStore, FileStore } from "@primeo/integrations/supabase";
import { DatabaseError } from "@primeo/integrations/supabase";
import type { AppSetting, Invitation, ManagedUser, StoredFile } from "@primeo/shared";
import { decodeJwt } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, OBSERVER_ID, TEST_SUPABASE_URL } from "./test-auth";

const ALL = [
  "users.read",
  "users.manage",
  "roles.read",
  "roles.manage",
  "settings.read",
  "settings.manage",
  "files.read",
  "files.upload",
  "files.delete",
  "audit.read",
];
const OBSERVER = ["settings.read", "files.read"];
const FILE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MISSION_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function memory() {
  const users: ManagedUser[] = [
    {
      id: EXECUTIVE_ID,
      email: "pdg@primeo.test",
      fullName: "PDG",
      jobTitle: null,
      role: "executive",
      isActive: true,
      lastSeenAt: null,
    },
    {
      id: OBSERVER_ID,
      email: "observateur@primeo.test",
      fullName: "Observateur",
      jobTitle: null,
      role: "observer",
      isActive: true,
      lastSeenAt: null,
    },
  ];
  const invitations: Invitation[] = [];
  const access = (token: { executive: boolean }): AccessStore => ({
    async myPermissions() {
      return token.executive ? ALL : OBSERVER;
    },
    async listUsers() {
      return users;
    },
    async setUserRole(id, role) {
      if (id === EXECUTIVE_ID)
        throw new DatabaseError({
          message: "Vous ne pouvez pas modifier votre propre rôle.",
          code: "23514",
        });
      const user = users.find((item) => item.id === id);
      if (!user) throw new DatabaseError({ message: "Utilisateur introuvable.", code: "P0002" });
      user.role = role;
    },
    async setUserActive(id, active) {
      const user = users.find((item) => item.id === id);
      if (!user) throw new DatabaseError({ message: "Utilisateur introuvable.", code: "P0002" });
      user.isActive = active;
    },
    async listInvitations() {
      return invitations;
    },
    async invite(email, role) {
      if (users.some((user) => user.email === email)) {
        throw new DatabaseError({ message: "Cette adresse a déjà un compte.", code: "23505" });
      }
      const invitation: Invitation = {
        id: crypto.randomUUID(),
        email,
        role,
        status: "open",
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 864e5).toISOString(),
      };
      invitations.push(invitation);
      return invitation;
    },
    async revokeInvitation(id) {
      const invitation = invitations.find((item) => item.id === id && item.status === "open");
      if (!invitation) return false;
      invitation.status = "revoked";
      return true;
    },
    async roleMatrix() {
      return {
        roles: [
          { role: "executive", permissions: ALL },
          { role: "observer", permissions: OBSERVER },
        ],
      } as never;
    },
    async setRolePermission(role) {
      if (role === "executive")
        throw new DatabaseError({
          message: "Les permissions du rôle executive ne sont pas modifiables.",
          code: "23514",
        });
    },
  });

  const settings: AppSetting[] = [
    {
      key: "feature.file_uploads",
      category: "feature_flag",
      label: "Dépôt de fichiers",
      description: "d",
      valueType: "boolean",
      value: true,
      defaultValue: true,
      constraints: {},
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
      key: "threshold.error_alert_per_hour",
      category: "threshold",
      label: "Erreurs",
      description: "d",
      valueType: "number",
      value: 20,
      defaultValue: 20,
      constraints: { min: 1, max: 1000 },
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
  ];
  const settingsStore: AppSettingsStore = {
    async list() {
      return settings;
    },
    async get(key) {
      return settings.find((item) => item.key === key) ?? null;
    },
    async set(key, value) {
      const setting = settings.find((item) => item.key === key);
      if (!setting) return null;
      if (typeof value !== typeof setting.value)
        throw new DatabaseError({
          message: "Réglage x : Valeur attendue : nombre.",
          code: "23514",
        });
      setting.value = value as never;
      return setting;
    },
    async reset(key) {
      const setting = settings.find((item) => item.key === key);
      if (!setting) return null;
      setting.value = setting.defaultValue;
      return setting;
    },
  };

  const files = new Map<string, StoredFile>();
  const fileStore: FileStore = {
    async upload(file) {
      const stored: StoredFile = {
        id: FILE_ID,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
        category: file.category,
        description: file.description,
        uploadedBy: EXECUTIVE_ID,
        createdAt: new Date().toISOString(),
        links: [],
      };
      files.set(stored.id, stored);
      return stored;
    },
    async list(filter) {
      return [...files.values()].filter(
        (file) => !filter.category || file.category === filter.category,
      );
    },
    async get(id) {
      return files.get(id) ?? null;
    },
    async update(id, patch) {
      const file = files.get(id);
      if (!file) return null;
      Object.assign(
        file,
        Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
      );
      return file;
    },
    async remove(id) {
      return files.delete(id);
    },
    async signedDownload(id) {
      const file = files.get(id);
      return file ? { url: `https://stockage.test/signed/${id}?token=x`, name: file.name } : null;
    },
    async link(id, link) {
      const file = files.get(id);
      if (!file) return null;
      file.links.push({ id: crypto.randomUUID(), ...link });
      return file;
    },
    async unlink(id, linkId) {
      const file = files.get(id);
      const index = file?.links.findIndex((item) => item.id === linkId) ?? -1;
      if (!file || index < 0) return false;
      file.links.splice(index, 1);
      return true;
    },
  };
  return { access, settingsStore, fileStore, settings, files };
}

function multipartBody(
  parts: { name: string; value?: string; filename?: string; type?: string; data?: Buffer }[],
) {
  const boundary = "----primeo-test-boundary";
  const chunks: Buffer[] = [];
  for (const part of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"`;
    if (part.filename)
      head += `; filename="${part.filename}"\r\nContent-Type: ${part.type ?? "application/octet-stream"}`;
    chunks.push(
      Buffer.from(`${head}\r\n\r\n`),
      part.data ?? Buffer.from(part.value ?? ""),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");

describe("API — accès, configuration et fichiers", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const mem = memory();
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
        // Le jeton identifie la personne ; l'accès en mémoire suit son rôle.
        createAccessStore: (token) =>
          mem.access({ executive: decodeJwt(token).sub === EXECUTIVE_ID }),
        createAppSettingsStore: () => mem.settingsStore,
        createFileStore: () => mem.fileStore,
      },
    );
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it.each([
    ["GET", "/me/access"],
    ["GET", "/users"],
    ["PATCH", `/users/${OBSERVER_ID}`],
    ["GET", "/invitations"],
    ["POST", "/invitations"],
    ["GET", "/roles"],
    ["GET", "/settings"],
    ["GET", "/files"],
    ["POST", "/files"],
    ["GET", `/files/${FILE_ID}/download`],
  ] as const)("%s %s exige une authentification", async (method, url) => {
    expect((await app.inject({ method, url })).statusCode).toBe(401);
  });

  describe("accès", () => {
    it("renvoie le rôle et les permissions", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/me/access",
        headers: await observer(),
      });
      expect(response.json()).toEqual({ role: "observer", permissions: [...OBSERVER].sort() });
    });

    it("refuse 403 sans la permission, avec un message clair", async () => {
      for (const [method, url] of [
        ["GET", "/users"],
        ["GET", "/roles"],
        ["POST", "/invitations"],
      ] as const) {
        const response = await app.inject({
          method,
          url,
          headers: await observer(),
          ...(method === "POST" ? { payload: { email: "a@b.fr", role: "observer" } } : {}),
        });
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({
          error: "forbidden",
          message: expect.stringContaining("permission"),
        });
      }
    });

    it("liste les utilisateurs, invite, refuse doublon et rôle executive, puis révoque", async () => {
      const list = await app.inject({ method: "GET", url: "/users", headers: await pdg() });
      expect(list.json().items).toHaveLength(2);

      const invited = await app.inject({
        method: "POST",
        url: "/invitations",
        headers: await pdg(),
        payload: { email: " Nouveau@Primeo.test ", role: "administrator" },
      });
      expect(invited.statusCode).toBe(201);
      expect(invited.json()).toMatchObject({ email: "nouveau@primeo.test", status: "open" });

      const executive = await app.inject({
        method: "POST",
        url: "/invitations",
        headers: await pdg(),
        payload: { email: "x@primeo.test", role: "executive" },
      });
      expect(executive.statusCode).toBe(400);

      const duplicate = await app.inject({
        method: "POST",
        url: "/invitations",
        headers: await pdg(),
        payload: { email: "observateur@primeo.test", role: "observer" },
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().message).toBe("Cette adresse a déjà un compte.");

      const revoke = await app.inject({
        method: "DELETE",
        url: `/invitations/${invited.json().id}`,
        headers: await pdg(),
      });
      expect(revoke.statusCode).toBe(200);
      const again = await app.inject({
        method: "DELETE",
        url: `/invitations/${invited.json().id}`,
        headers: await pdg(),
      });
      expect(again.statusCode).toBe(404);
    });

    it("change le rôle ; les règles de la base remontent en messages clairs", async () => {
      const ok = await app.inject({
        method: "PATCH",
        url: `/users/${OBSERVER_ID}`,
        headers: await pdg(),
        payload: { role: "administrator", isActive: false },
      });
      expect(ok.json()).toMatchObject({ role: "administrator", isActive: false });

      const self = await app.inject({
        method: "PATCH",
        url: `/users/${EXECUTIVE_ID}`,
        headers: await pdg(),
        payload: { role: "observer" },
      });
      expect(self.statusCode).toBe(400);
      expect(self.json().message).toBe("Vous ne pouvez pas modifier votre propre rôle.");

      const empty = await app.inject({
        method: "PATCH",
        url: `/users/${OBSERVER_ID}`,
        headers: await pdg(),
        payload: {},
      });
      expect(empty.statusCode).toBe(400);
    });

    it("n'autorise pas à modifier les permissions de executive", async () => {
      const response = await app.inject({
        method: "PUT",
        url: "/roles/executive/permissions/files.read",
        headers: await pdg(),
        payload: { granted: false },
      });
      expect(response.statusCode).toBe(400);
      const unknown = await app.inject({
        method: "PUT",
        url: "/roles/observer/permissions/inconnue.code",
        headers: await pdg(),
        payload: { granted: true },
      });
      expect(unknown.statusCode).toBe(400);
      const ok = await app.inject({
        method: "PUT",
        url: "/roles/observer/permissions/files.read",
        headers: await pdg(),
        payload: { granted: true },
      });
      expect(ok.statusCode).toBe(200);
    });
  });

  describe("configuration", () => {
    it("liste pour qui a settings.read, modifie seulement avec settings.manage", async () => {
      expect(
        (await app.inject({ method: "GET", url: "/settings", headers: await observer() }))
          .statusCode,
      ).toBe(200);
      const denied = await app.inject({
        method: "PUT",
        url: "/settings/threshold.error_alert_per_hour",
        headers: await observer(),
        payload: { value: 5 },
      });
      expect(denied.statusCode).toBe(403);
      const ok = await app.inject({
        method: "PUT",
        url: "/settings/threshold.error_alert_per_hour",
        headers: await pdg(),
        payload: { value: 5 },
      });
      expect(ok.json()).toMatchObject({ value: 5 });
    });

    it("renvoie le message de la base pour une valeur invalide, 404 pour une clé inconnue", async () => {
      const invalid = await app.inject({
        method: "PUT",
        url: "/settings/threshold.error_alert_per_hour",
        headers: await pdg(),
        payload: { value: "beaucoup" },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().message).toContain("nombre");
      const unknown = await app.inject({
        method: "PUT",
        url: "/settings/general.inexistant",
        headers: await pdg(),
        payload: { value: 1 },
      });
      expect(unknown.statusCode).toBe(404);
      const badKey = await app.inject({
        method: "PUT",
        url: "/settings/CLE%20INVALIDE",
        headers: await pdg(),
        payload: { value: 1 },
      });
      expect(badKey.statusCode).toBe(400);
    });

    it("rétablit la valeur par défaut", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/settings/threshold.error_alert_per_hour/reset",
        headers: await pdg(),
      });
      expect(response.json()).toMatchObject({ value: 20 });
    });
  });

  describe("fichiers", () => {
    const upload = async (
      parts: Parameters<typeof multipartBody>[0],
      headers?: Record<string, string>,
    ) => {
      const { payload, contentType } = multipartBody(parts);
      return app.inject({
        method: "POST",
        url: "/files",
        headers: { ...(headers ?? (await pdg())), "content-type": contentType },
        payload,
      });
    };

    it("dépose un PDF : nom nettoyé, empreinte, catégorie", async () => {
      const response = await upload([
        { name: "category", value: "report" },
        { name: "description", value: "  Bilan  " },
        { name: "file", filename: "../../Bilan été 2026?.pdf", type: "application/pdf", data: PDF },
      ]);
      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body).toMatchObject({
        category: "report",
        description: "Bilan",
        mimeType: "application/pdf",
        sizeBytes: PDF.length,
      });
      expect(body.name).toBe("Bilan ete 2026_.pdf");
      expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("refuse un contenu qui ne correspond pas au type, un type interdit, un fichier vide", async () => {
      const fake = await upload([
        {
          name: "file",
          filename: "faux.pdf",
          type: "application/pdf",
          data: Buffer.from("<html><script>alert(1)</script></html>"),
        },
      ]);
      expect(fake.statusCode).toBe(400);
      const html = await upload([
        { name: "file", filename: "page.html", type: "text/html", data: Buffer.from("<p>x</p>") },
      ]);
      expect(html.statusCode).toBe(400);
      const svg = await upload([
        { name: "file", filename: "a.svg", type: "image/svg+xml", data: Buffer.from("<svg/>") },
      ]);
      expect(svg.statusCode).toBe(400);
      const empty = await upload([
        { name: "file", filename: "vide.txt", type: "text/plain", data: Buffer.alloc(0) },
      ]);
      expect(empty.statusCode).toBe(400);
      const binaryAsText = await upload([
        {
          name: "file",
          filename: "b.txt",
          type: "text/plain",
          data: Buffer.from([0x68, 0x00, 0x69]),
        },
      ]);
      expect(binaryAsText.statusCode).toBe(400);
      const category = await upload([
        { name: "category", value: "secret" },
        { name: "file", filename: "a.txt", type: "text/plain", data: Buffer.from("ok") },
      ]);
      expect(category.statusCode).toBe(400);
    });

    it("refuse un fichier de plus de 25 Mo (413)", async () => {
      const big = Buffer.alloc(26_214_401, 0x61);
      const response = await upload([
        { name: "file", filename: "gros.txt", type: "text/plain", data: big },
      ]);
      expect(response.statusCode).toBe(413);
    });

    it("refuse le dépôt sans la permission ou si la fonctionnalité est désactivée", async () => {
      const denied = await upload(
        [{ name: "file", filename: "a.txt", type: "text/plain", data: Buffer.from("ok") }],
        await observer(),
      );
      expect(denied.statusCode).toBe(403);
      mem.settings[0]!.value = false;
      const off = await upload([
        { name: "file", filename: "a.txt", type: "text/plain", data: Buffer.from("ok") },
      ]);
      expect(off.statusCode).toBe(403);
      expect(off.json().message).toContain("désactivé");
      mem.settings[0]!.value = true;
    });

    it("liste, filtre, consulte, télécharge via une URL signée, rattache et détache", async () => {
      const list = await app.inject({
        method: "GET",
        url: "/files?category=report",
        headers: await observer(),
      });
      expect(list.json().items).toHaveLength(1);
      expect(
        (await app.inject({ method: "GET", url: "/files?category=nimporte", headers: await pdg() }))
          .statusCode,
      ).toBe(400);

      const download = await app.inject({
        method: "GET",
        url: `/files/${FILE_ID}/download`,
        headers: await observer(),
      });
      expect(download.json()).toMatchObject({
        expiresInSeconds: 60,
        url: expect.stringContaining("signed"),
      });

      const linked = await app.inject({
        method: "POST",
        url: `/files/${FILE_ID}/links`,
        headers: await pdg(),
        payload: { entityType: "mission", entityId: MISSION_ID },
      });
      expect(linked.statusCode).toBe(201);
      const linkId = linked.json().links[0].id;
      const badEntity = await app.inject({
        method: "POST",
        url: `/files/${FILE_ID}/links`,
        headers: await pdg(),
        payload: { entityType: "facture", entityId: MISSION_ID },
      });
      expect(badEntity.statusCode).toBe(400);
      const unlinked = await app.inject({
        method: "DELETE",
        url: `/files/${FILE_ID}/links/${linkId}`,
        headers: await pdg(),
      });
      expect(unlinked.statusCode).toBe(200);
    });

    it("modifie, puis supprime (files.delete requis) ; 404 ensuite", async () => {
      const patch = await app.inject({
        method: "PATCH",
        url: `/files/${FILE_ID}`,
        headers: await pdg(),
        payload: { category: "other", description: null },
      });
      expect(patch.json()).toMatchObject({ category: "other", description: null });
      expect(
        (
          await app.inject({
            method: "DELETE",
            url: `/files/${FILE_ID}`,
            headers: await observer(),
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await app.inject({ method: "DELETE", url: `/files/${FILE_ID}`, headers: await pdg() }))
          .statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ method: "GET", url: `/files/${FILE_ID}`, headers: await pdg() }))
          .statusCode,
      ).toBe(404);
      expect(
        (await app.inject({ method: "GET", url: "/files/pas-un-uuid", headers: await pdg() }))
          .statusCode,
      ).toBe(400);
    });
  });
});
