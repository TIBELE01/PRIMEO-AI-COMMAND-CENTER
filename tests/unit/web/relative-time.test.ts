import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "../../../apps/web/src/utils/relative-time";

const NOW = new Date("2026-12-03T12:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

describe("formatRelativeTime", () => {
  it.each([
    [10, "à l'instant"],
    [59, "à l'instant"],
    [60, "il y a 1 minute"],
    [5 * 60, "il y a 5 minutes"],
    [3600, "il y a 1 heure"],
    [3 * 3600, "il y a 3 heures"],
    [24 * 3600, "hier"],
    [3 * 24 * 3600, "il y a 3 jours"],
    [14 * 24 * 3600, "il y a 2 semaines"],
    [90 * 24 * 3600, "il y a 3 mois"],
  ])("il y a %i s → %s", (seconds, expected) => {
    expect(formatRelativeTime(ago(seconds), NOW)).toBe(expected);
  });

  it("gère une date invalide sans planter", () => {
    expect(formatRelativeTime("pas-une-date", NOW)).toBe("");
  });
});
