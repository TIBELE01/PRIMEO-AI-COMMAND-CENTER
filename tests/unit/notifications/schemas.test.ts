import { Constants } from "@primeo/integrations/supabase";
import {
  listNotificationsQuerySchema,
  markNotificationsSchema,
  NOTIFICATION_SEVERITIES,
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_LABELS,
  notificationDraftSchema,
} from "@primeo/shared";
import { describe, expect, it } from "vitest";

describe("schémas de notification", () => {
  it("restent alignés sur les types énumérés de la base", () => {
    expect([...NOTIFICATION_TYPES]).toEqual([...Constants.public.Enums.notification_type]);
    expect([...NOTIFICATION_SEVERITIES]).toEqual([...Constants.public.Enums.severity]);
  });

  it("chaque type a un libellé", () => {
    for (const type of NOTIFICATION_TYPES) {
      expect(NOTIFICATION_TYPE_LABELS[type], type).toBeTruthy();
    }
  });

  it("la requête de liste a des valeurs par défaut et des bornes", () => {
    expect(listNotificationsQuerySchema.parse({})).toEqual({ filter: "all", limit: 20 });
    expect(listNotificationsQuerySchema.parse({ limit: "50", filter: "unread" })).toMatchObject({
      limit: 50,
      filter: "unread",
    });
    expect(listNotificationsQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ filter: "autre" }).success).toBe(false);
  });

  it("le marquage exige soit des identifiants, soit « toutes », pas les deux", () => {
    const id = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
    expect(markNotificationsSchema.safeParse({ ids: [id] }).success).toBe(true);
    expect(markNotificationsSchema.safeParse({ all: true }).success).toBe(true);
    expect(markNotificationsSchema.safeParse({}).success).toBe(false);
    expect(markNotificationsSchema.safeParse({ ids: [id], all: true }).success).toBe(false);
    expect(markNotificationsSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(markNotificationsSchema.safeParse({ ids: ["pas-un-uuid"] }).success).toBe(false);
    expect(markNotificationsSchema.safeParse({ all: false }).success).toBe(false);
  });

  it("le brouillon applique la gravité par défaut et nettoie le texte", () => {
    const draft = notificationDraftSchema.parse({ type: "alert", title: "  Budget dépassé  " });
    expect(draft).toMatchObject({ severity: "info", title: "Budget dépassé" });
  });

  it.each([
    ["un titre vide", { type: "alert", title: "  " }],
    ["un titre trop long", { type: "alert", title: "x".repeat(201) }],
    ["un type inconnu", { type: "inconnu", title: "Titre" }],
    ["un lien externe", { type: "alert", title: "T", linkPath: "https://site.test" }],
    ["un lien protocole-relatif", { type: "alert", title: "T", linkPath: "//site.test" }],
    ["un lien relatif", { type: "alert", title: "T", linkPath: "missions" }],
    ["un identifiant d'entité invalide", { type: "alert", title: "T", entityId: "42" }],
  ])("le brouillon refuse %s", (_label, draft) => {
    expect(notificationDraftSchema.safeParse(draft).success).toBe(false);
  });

  it("le brouillon accepte les chemins internes", () => {
    for (const linkPath of ["/", "/approvals", "/missions/M-1?tab=resume"]) {
      expect(
        notificationDraftSchema.safeParse({ type: "system", title: "T", linkPath }).success,
        linkPath,
      ).toBe(true);
    }
  });
});
