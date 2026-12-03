import {
  changePasswordSchema,
  mergePreferences,
  parsePreferences,
  preferencesPatchSchema,
  profileUpdateSchema,
} from "@primeo/shared";
import { describe, expect, it } from "vitest";

describe("préférences", () => {
  it("une ligne vide donne des préférences complètes par défaut", () => {
    const preferences = parsePreferences({});
    expect(preferences.theme).toBe("system");
    expect(preferences.timeZone).toBe("Europe/Paris");
    expect(Object.values(preferences.notifications.toasts).every(Boolean)).toBe(true);
  });

  it("retombe sur les valeurs par défaut face à un contenu illisible", () => {
    expect(parsePreferences({ theme: "rose" }).theme).toBe("system");
    expect(parsePreferences(null).timeZone).toBe("Europe/Paris");
  });

  it("fusionne un patch partiel sans toucher au reste", () => {
    const merged = mergePreferences(parsePreferences({ theme: "dark" }), {
      notifications: { toasts: { system: false } },
    });
    expect(merged.theme).toBe("dark");
    expect(merged.notifications.toasts.system).toBe(false);
    expect(merged.notifications.toasts.alert).toBe(true);
  });

  it.each([
    ["patch vide", {}],
    ["champ inconnu", { couleur: "bleu" }],
    ["fuseau inconnu", { timeZone: "Mars/Olympus" }],
    ["type de notification inconnu", { notifications: { toasts: { spam: true } } }],
  ])("refuse un patch invalide : %s", (_label, patch) => {
    expect(preferencesPatchSchema.safeParse(patch).success).toBe(false);
  });
});

describe("mise à jour du profil", () => {
  it("nettoie le nom et accepte un téléphone vide à effacer (null)", () => {
    expect(profileUpdateSchema.parse({ fullName: "  Ada  ", phone: null })).toEqual({
      fullName: "Ada",
      phone: null,
    });
  });

  it("n'accepte pas de modifier le rôle ou l'e-mail", () => {
    expect(profileUpdateSchema.safeParse({ role: "administrator" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ email: "x@y.fr" }).success).toBe(false);
  });
});

describe("changement de mot de passe", () => {
  const valid = {
    currentPassword: "AncienMotDePasse1",
    password: "NouveauMotDePasse2",
    passwordConfirmation: "NouveauMotDePasse2",
  };

  it("accepte un nouveau mot de passe conforme", () => {
    expect(changePasswordSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ["confirmation différente", { passwordConfirmation: "Autre12345678" }, "passwordConfirmation"],
    [
      "identique à l'actuel",
      { password: "AncienMotDePasse1", passwordConfirmation: "AncienMotDePasse1" },
      "password",
    ],
    ["trop court", { password: "Court1", passwordConfirmation: "Court1" }, "password"],
    ["actuel manquant", { currentPassword: "" }, "currentPassword"],
  ])("refuse : %s", (_label, override, field) => {
    const result = changePasswordSchema.safeParse({ ...valid, ...override });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((i) => i.path[0])).toContain(field);
  });
});
