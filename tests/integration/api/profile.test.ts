import type { ProfileStore } from "@primeo/integrations/supabase";
import {
  mergePreferences,
  parsePreferences,
  type ActiveSession,
  type Profile,
} from "@primeo/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../../apps/api/src/app";
import { parseApiEnv } from "../../../apps/api/src/config/env";
import { createTestAuth, EXECUTIVE_ID, TEST_SUPABASE_URL } from "./test-auth";

const SESSION_A = "11111111-1111-4111-8111-111111111111";
const SESSION_B = "22222222-2222-4222-8222-222222222222";
const SESSION_C = "33333333-3333-4333-8333-333333333333";

function memoryStore() {
  let profile: Profile | null = {
    id: EXECUTIVE_ID,
    email: "pdg@primeo.test",
    fullName: "Président Primeo",
    phone: null,
    jobTitle: null,
    role: "executive",
    preferences: parsePreferences({}),
  };
  const sessions: Omit<ActiveSession, "current">[] = [SESSION_A, SESSION_B, SESSION_C].map(
    (id, index) => ({
      id,
      createdAt: `2026-12-0${index + 1}T08:00:00+00:00`,
      lastSeenAt: `2026-12-0${index + 1}T09:00:00+00:00`,
      userAgent: "Firefox",
      ip: "203.0.113.7",
    }),
  );
  const store: ProfileStore = {
    async get() {
      return profile;
    },
    async update(patch) {
      if (!profile) return null;
      profile = { ...profile, ...patch } as Profile;
      return profile;
    },
    async savePreferences(preferences) {
      if (!profile) return null;
      profile = { ...profile, preferences };
      return preferences;
    },
    async listSessions() {
      return [...sessions];
    },
    async revokeSession(id) {
      const index = sessions.findIndex((session) => session.id === id);
      if (index < 0) return false;
      sessions.splice(index, 1);
      return true;
    },
  };
  return { store, sessions, clear: () => (profile = null) };
}

describe("API — profil, préférences et sessions", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: Awaited<ReturnType<typeof createTestAuth>>;
  const memory = memoryStore();

  const headers = async () => ({ authorization: `Bearer ${await auth.token()}` });

  beforeAll(async () => {
    auth = await createTestAuth();
    app = await buildApp(
      parseApiEnv({
        NODE_ENV: "test",
        NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      }),
      {
        verifyAccessToken: async (token) => ({
          ...(await auth.verifyAccessToken(token)),
          sessionId: SESSION_A,
        }),
        loadUserProfile: auth.loadUserProfile,
        createProfileStore: () => memory.store,
      },
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ["GET", "/profile"],
    ["PATCH", "/profile"],
    ["PATCH", "/profile/preferences"],
    ["GET", "/sessions"],
    ["DELETE", `/sessions/${SESSION_B}`],
    ["POST", "/sessions/revoke-others"],
    ["GET", "/openapi.json"],
  ] as const)("%s %s exige une authentification", async (method, url) => {
    const response = await app.inject({ method, url });
    expect(response.statusCode).toBe(401);
  });

  it("renvoie le profil", async () => {
    const response = await app.inject({ method: "GET", url: "/profile", headers: await headers() });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ email: "pdg@primeo.test", role: "executive" });
  });

  it("modifie les informations personnelles", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/profile",
      headers: await headers(),
      payload: { fullName: "  Primeo PDG ", phone: "+33 6 12 34 56 78", jobTitle: "Président" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ fullName: "Primeo PDG", jobTitle: "Président" });
  });

  it.each([
    ["un corps vide", {}],
    ["un nom vide", { fullName: "  " }],
    ["un champ inconnu (rôle)", { role: "admin" }],
    ["un téléphone invalide", { phone: "abc" }],
  ])("refuse %s avec des détails de validation", async (_label, payload) => {
    const response = await app.inject({
      method: "PATCH",
      url: "/profile",
      headers: await headers(),
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "validation_error" });
  });

  it("fusionne les préférences sans écraser le reste", async () => {
    const first = await app.inject({
      method: "PATCH",
      url: "/profile/preferences",
      headers: await headers(),
      payload: { theme: "dark" },
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: "PATCH",
      url: "/profile/preferences",
      headers: await headers(),
      payload: { timeZone: "America/Montreal" },
    });
    expect(second.json()).toMatchObject({ theme: "dark", timeZone: "America/Montreal" });
    expect(mergePreferences(parsePreferences({}), { theme: "light" }).theme).toBe("light");
  });

  it.each([
    ["un thème inconnu", { theme: "rose" }],
    ["un fuseau horaire inconnu", { timeZone: "Mars/Olympus" }],
  ])("refuse %s", async (_label, payload) => {
    const response = await app.inject({
      method: "PATCH",
      url: "/profile/preferences",
      headers: await headers(),
      payload,
    });
    expect(response.statusCode).toBe(400);
  });

  it("liste les sessions en marquant la session en cours", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/sessions",
      headers: await headers(),
    });
    const items = response.json().items as ActiveSession[];
    expect(items.map((item) => item.current)).toEqual([true, false, false]);
  });

  it("refuse de fermer la session en cours (409)", async () => {
    const response = await app.inject({
      method: "DELETE",
      url: `/sessions/${SESSION_A}`,
      headers: await headers(),
    });
    expect(response.statusCode).toBe(409);
  });

  it("refuse un identifiant de session invalide (400) et une session inconnue (404)", async () => {
    const invalid = await app.inject({
      method: "DELETE",
      url: "/sessions/pas-un-uuid",
      headers: await headers(),
    });
    expect(invalid.statusCode).toBe(400);
    const unknown = await app.inject({
      method: "DELETE",
      url: "/sessions/44444444-4444-4444-8444-444444444444",
      headers: await headers(),
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("ferme une autre session puis toutes les autres", async () => {
    const one = await app.inject({
      method: "DELETE",
      url: `/sessions/${SESSION_B}`,
      headers: await headers(),
    });
    expect(one.json()).toEqual({ revoked: 1 });
    const rest = await app.inject({
      method: "POST",
      url: "/sessions/revoke-others",
      headers: await headers(),
    });
    expect(rest.json()).toEqual({ revoked: 1 });
    expect(memory.sessions.map((session) => session.id)).toEqual([SESSION_A]);
  });

  it("sert la documentation OpenAPI aux personnes connectées", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/openapi.json",
      headers: await headers(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().paths).toHaveProperty("/sessions");
  });

  it("renvoie 404 quand la ligne de profil n'existe pas", async () => {
    memory.clear();
    const response = await app.inject({ method: "GET", url: "/profile", headers: await headers() });
    expect(response.statusCode).toBe(404);
  });
});
