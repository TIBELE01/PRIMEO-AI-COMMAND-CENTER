import { describe, expect, it } from "vitest";
import {
  isWithinTimeWindow,
  resolveMimeType,
  sanitizeFileName,
  sniffMimeType,
} from "@primeo/shared";

const bytes = (...values: number[]) => Uint8Array.from(values);
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47);

describe("sanitizeFileName", () => {
  it.each([
    ["../../etc/passwd", "passwd"],
    ["C:\\dossier\\Bilan.pdf", "Bilan.pdf"],
    ["Bilan été 2026?.pdf", "Bilan ete 2026_.pdf"],
    ["..cache", "cache"],
    ["", "fichier"],
    ["\u0000\u0007", "fichier"],
  ])("%j → %j", (input, expected) => expect(sanitizeFileName(input)).toBe(expected));

  it("borne la longueur en gardant l'extension", () => {
    const name = sanitizeFileName(`${"a".repeat(300)}.pdf`);
    expect(name.length).toBeLessThanOrEqual(120);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("détection du type réel", () => {
  it("reconnaît les signatures", () => {
    expect(sniffMimeType(PDF)).toBe("application/pdf");
    expect(sniffMimeType(PNG)).toBe("image/png");
    expect(sniffMimeType(bytes(0x68, 0x69))).toBeNull();
  });
  it("accepte un contenu cohérent avec le type déclaré", () => {
    expect(resolveMimeType("application/pdf", PDF)).toBe("application/pdf");
    expect(resolveMimeType("text/plain; charset=utf-8", new TextEncoder().encode("bonjour"))).toBe(
      "text/plain",
    );
    expect(
      resolveMimeType(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes(0x50, 0x4b, 0x03, 0x04),
      ),
    ).toContain("wordprocessingml");
  });
  it("refuse un type interdit, un faux type et un texte binaire", () => {
    expect(resolveMimeType("text/html", new TextEncoder().encode("<p>"))).toBeNull();
    expect(resolveMimeType("image/svg+xml", new TextEncoder().encode("<svg/>"))).toBeNull();
    expect(resolveMimeType("application/pdf", PNG)).toBeNull();
    expect(resolveMimeType("text/plain", PDF)).toBeNull();
    expect(resolveMimeType("text/plain", bytes(0x61, 0x00))).toBeNull();
  });
});

describe("isWithinTimeWindow", () => {
  const window = { start: "07:00", end: "20:00", days: [1, 2, 3, 4, 5], timeZone: "Europe/Paris" };
  it("tient compte du jour et de l'heure locale du fuseau", () => {
    expect(isWithinTimeWindow(window, new Date("2026-12-07T10:00:00+01:00"))).toBe(true); // lundi
    expect(isWithinTimeWindow(window, new Date("2026-12-07T21:00:00+01:00"))).toBe(false);
    expect(isWithinTimeWindow(window, new Date("2026-12-07T06:59:00+01:00"))).toBe(false);
    expect(isWithinTimeWindow(window, new Date("2026-12-06T10:00:00+01:00"))).toBe(false); // dimanche
  });
  it("gère une plage de nuit qui passe minuit", () => {
    const night = { ...window, start: "22:00", end: "06:00", days: [1, 2, 3, 4, 5, 6, 7] };
    expect(isWithinTimeWindow(night, new Date("2026-12-07T23:30:00+01:00"))).toBe(true);
    expect(isWithinTimeWindow(night, new Date("2026-12-07T03:00:00+01:00"))).toBe(true);
    expect(isWithinTimeWindow(night, new Date("2026-12-07T12:00:00+01:00"))).toBe(false);
  });
});
