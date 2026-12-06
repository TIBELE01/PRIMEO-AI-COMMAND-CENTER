import {
  describeSchedule,
  formatHours,
  groupCommentThreads,
  missionAnalyticsQuerySchema,
  missionDeliverableReviewSchema,
  missionScheduleInputSchema,
  missionTemplateInputSchema,
  type MissionThreadComment,
} from "@primeo/shared";
import { describe, expect, it } from "vitest";

const ID = "11111111-2222-4333-8444-555555555555";
const comment = (id: string, parentId: string | null, createdAt: string): MissionThreadComment => ({
  id,
  missionId: ID,
  parentId,
  authorType: "user",
  authorName: "PDG",
  authorAgentId: null,
  body: id,
  createdAt,
});

describe("fils de discussion", () => {
  it("regroupe les réponses sous leur commentaire racine, dans l'ordre chronologique", () => {
    const threads = groupCommentThreads([
      comment("r2", "a", "2026-01-01T10:05:00.000Z"),
      comment("b", null, "2026-01-01T11:00:00.000Z"),
      comment("a", null, "2026-01-01T10:00:00.000Z"),
      comment("r1", "a", "2026-01-01T10:01:00.000Z"),
    ]);
    expect(threads.map((t) => t.root.id)).toEqual(["a", "b"]);
    expect(threads[0]?.replies.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(threads[1]?.replies).toEqual([]);
  });
  it("accepte une liste vide", () => {
    expect(groupCommentThreads([])).toEqual([]);
  });
});

describe("décision sur un livrable", () => {
  it("approuver ne demande pas de motif, la reprise oui", () => {
    expect(missionDeliverableReviewSchema.safeParse({ decision: "approve" }).success).toBe(true);
    expect(missionDeliverableReviewSchema.safeParse({ decision: "revise" }).success).toBe(false);
    expect(
      missionDeliverableReviewSchema.safeParse({ decision: "revise", note: "  " }).success,
    ).toBe(false);
    expect(
      missionDeliverableReviewSchema.safeParse({ decision: "revise", note: "Ajouter les chiffres" })
        .success,
    ).toBe(true);
  });
});

describe("récurrence", () => {
  const base = { name: "Revue", templateId: ID };
  it("exige le jour selon la fréquence et applique les valeurs par défaut", () => {
    expect(missionScheduleInputSchema.safeParse({ ...base, frequency: "weekly" }).success).toBe(
      false,
    );
    expect(missionScheduleInputSchema.safeParse({ ...base, frequency: "monthly" }).success).toBe(
      false,
    );
    const daily = missionScheduleInputSchema.parse({ ...base, frequency: "daily" });
    expect(daily).toMatchObject({ runTime: "08:00", timezone: "Europe/Paris" });
    expect(
      missionScheduleInputSchema.safeParse({ ...base, frequency: "weekly", weekday: 8 }).success,
    ).toBe(false);
    expect(
      missionScheduleInputSchema.safeParse({ ...base, frequency: "daily", runTime: "7:5" }).success,
    ).toBe(false);
  });
  it("décrit le calendrier en français", () => {
    expect(
      describeSchedule({ frequency: "daily", weekday: null, monthDay: null, runTime: "08:00:00" }),
    ).toBe("Tous les jours à 08:00");
    expect(
      describeSchedule({ frequency: "weekly", weekday: 1, monthDay: null, runTime: "09:30" }),
    ).toBe("Chaque lundi à 09:30");
    expect(
      describeSchedule({ frequency: "monthly", weekday: null, monthDay: 1, runTime: "08:00" }),
    ).toBe("Le 1er de chaque mois à 08:00");
    expect(
      describeSchedule({ frequency: "monthly", weekday: null, monthDay: 15, runTime: "08:00" }),
    ).toBe("Le 15 de chaque mois à 08:00");
  });
});

describe("modèles", () => {
  it("applique priorité et directeurs par défaut, borne l'échéance", () => {
    const parsed = missionTemplateInputSchema.parse({ name: "N", title: "T" });
    expect(parsed).toMatchObject({ priority: "normal", assignments: [] });
    expect(
      missionTemplateInputSchema.safeParse({ name: "N", title: "T", dueOffsetDays: 0 }).success,
    ).toBe(false);
    expect(missionTemplateInputSchema.safeParse({ name: "", title: "T" }).success).toBe(false);
  });
});

describe("analytique", () => {
  it("période de 90 jours par semaine par défaut ; refuse les valeurs hors bornes", () => {
    expect(missionAnalyticsQuerySchema.parse({})).toEqual({ days: 90, bucket: "week" });
    expect(missionAnalyticsQuerySchema.parse({ days: "30", bucket: "month" })).toEqual({
      days: 30,
      bucket: "month",
    });
    expect(missionAnalyticsQuerySchema.safeParse({ days: "0" }).success).toBe(false);
    expect(missionAnalyticsQuerySchema.safeParse({ bucket: "year" }).success).toBe(false);
  });
  it("formate les durées", () => {
    expect(formatHours(null)).toBe("—");
    expect(formatHours(0.4)).toBe("moins d'1 h");
    expect(formatHours(10)).toBe("10 h");
    expect(formatHours(12.5)).toBe("12,5 h");
    expect(formatHours(49)).toBe("2 j 1 h");
    expect(formatHours(72)).toBe("3 j");
  });
});
