import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
  signOutCalls: [] as unknown[],
  updateUser: vi.fn(),
  verifierSignIn: vi.fn(),
  verifierSignOut: vi.fn(),
  user: { email: "pdg@primeo.fr" } as { email: string } | null,
}));

vi.mock("@/services/profile/effects", () => ({
  writeThemeCookie: async (theme: string) => {
    state.cookieJar.set("primeo-theme", theme);
  },
  refreshApp: () => undefined,
}));
vi.mock("@/services/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
      updateUser: state.updateUser,
      signOut: async (options: unknown) => {
        state.signOutCalls.push(options);
        return { error: null };
      },
    },
  }),
}));
vi.mock("@/services/supabase/stateless", () => ({
  createStatelessSupabaseClient: () => ({
    auth: { signInWithPassword: state.verifierSignIn, signOut: state.verifierSignOut },
  }),
}));
vi.mock("@/services/profile/api", () => ({
  updatePreferences: vi.fn(async (patch: { theme?: string }) => ({
    theme: patch.theme ?? "system",
    timeZone: "Europe/Paris",
    notifications: { toasts: {} },
  })),
  updateProfile: vi.fn(),
  fetchSessions: vi.fn(),
  revokeSession: vi.fn(),
  revokeOtherSessions: vi.fn(),
}));

import {
  changePasswordAction,
  savePreferencesAction,
} from "../../../apps/web/src/services/profile/actions";

const input = {
  currentPassword: "Ancien12345678",
  password: "Nouveau12345678",
  passwordConfirmation: "Nouveau12345678",
};

beforeEach(() => {
  state.cookieJar.clear();
  state.signOutCalls.length = 0;
  state.user = { email: "pdg@primeo.fr" };
  state.verifierSignIn.mockReset().mockResolvedValue({ error: null });
  state.verifierSignOut.mockReset().mockResolvedValue({ error: null });
  state.updateUser.mockReset().mockResolvedValue({ error: null });
});

describe("changePasswordAction", () => {
  it("vérifie l'ancien mot de passe, change le nouveau puis ferme les autres sessions", async () => {
    const result = await changePasswordAction(input);
    expect(result).toMatchObject({ ok: true });
    expect(state.verifierSignIn).toHaveBeenCalledWith({
      email: "pdg@primeo.fr",
      password: "Ancien12345678",
    });
    expect(state.verifierSignOut).toHaveBeenCalled(); // session de vérification jetée
    expect(state.updateUser).toHaveBeenCalledWith({ password: "Nouveau12345678" });
    expect(state.signOutCalls).toEqual([{ scope: "others" }]);
  });

  it("refuse un ancien mot de passe incorrect sans rien modifier", async () => {
    state.verifierSignIn.mockResolvedValue({
      error: { code: "invalid_credentials", message: "x" },
    });
    const result = await changePasswordAction(input);
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { currentPassword: expect.any(String) },
    });
    expect(state.updateUser).not.toHaveBeenCalled();
    expect(state.signOutCalls).toEqual([]);
  });

  it("valide les entrées avant tout appel réseau", async () => {
    const result = await changePasswordAction({ ...input, passwordConfirmation: "autre" });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { passwordConfirmation: expect.any(String) },
    });
    expect(state.verifierSignIn).not.toHaveBeenCalled();
  });

  it("exige une session ouverte", async () => {
    state.user = null;
    const result = await changePasswordAction(input);
    expect(result.ok).toBe(false);
    expect(state.verifierSignIn).not.toHaveBeenCalled();
  });

  it("ne dit pas que le changement a réussi si Supabase le refuse", async () => {
    state.updateUser.mockResolvedValue({ error: { code: "weak_password", message: "x" } });
    const result = await changePasswordAction(input);
    expect(result).toMatchObject({ ok: false, message: "Ce mot de passe est trop faible." });
    expect(state.signOutCalls).toEqual([]);
  });
});

describe("savePreferencesAction", () => {
  it("mémorise le thème choisi dans le cookie", async () => {
    const result = await savePreferencesAction({ theme: "dark" });
    expect(result.ok).toBe(true);
    expect(state.cookieJar.get("primeo-theme")).toBe("dark");
  });

  it("refuse un patch invalide sans appeler l'API", async () => {
    const result = await savePreferencesAction({ theme: "rose" });
    expect(result.ok).toBe(false);
    expect(state.cookieJar.size).toBe(0);
  });
});
