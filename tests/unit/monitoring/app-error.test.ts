import {
  AppError,
  clientErrorReportSchema,
  fingerprintError,
  normalizeError,
  toErrorResponse,
  USER_MESSAGES,
} from "@primeo/shared";
import { describe, expect, it } from "vitest";

describe("normalizeError", () => {
  it("conserve une AppError telle quelle", () => {
    const error = new AppError("conflict", "doublon");
    expect(normalizeError(error)).toBe(error);
  });

  it.each([
    [{ statusCode: 400 }, "validation_error", 400],
    [{ statusCode: 401 }, "unauthorized", 401],
    [{ statusCode: 404 }, "not_found", 404],
    [{ statusCode: 413 }, "payload_too_large", 413],
    [{ statusCode: 429 }, "rate_limited", 429],
    [{ statusCode: 503 }, "dependency_unavailable", 503],
    [{ statusCode: 500 }, "internal_error", 500],
  ])("déduit le code de l'état HTTP %j", (input, code, status) => {
    const normalized = normalizeError(Object.assign(new Error("x"), input));
    expect(normalized.code).toBe(code);
    expect(normalized.statusCode).toBe(status);
  });

  it("ramène une erreur de validation zod à validation_error", () => {
    const result = clientErrorReportSchema.safeParse({});
    const normalized = normalizeError(result.error);
    expect(normalized.code).toBe("validation_error");
    expect(normalized.userMessage).toBe(USER_MESSAGES.validation_error);
  });

  it.each([
    ["texte", "texte"],
    [null, "null"],
    [undefined, "undefined"],
  ])("accepte une valeur levée non-Error : %j", (value, expected) => {
    const normalized = normalizeError(value);
    expect(normalized.code).toBe("internal_error");
    expect(normalized.message).toContain(expected);
  });

  it("ne plante pas sur un objet non sérialisable (référence circulaire)", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(normalizeError(circular).code).toBe("internal_error");
  });

  it("le message technique n'est jamais le message utilisateur", () => {
    const normalized = normalizeError(new Error("connexion refusée 10.0.0.5:5432"));
    expect(normalized.userMessage).not.toContain("10.0.0.5");
    expect(toErrorResponse(normalized, "req-1")).toEqual({
      error: "internal_error",
      message: USER_MESSAGES.internal_error,
      requestId: "req-1",
    });
  });
});

describe("fingerprintError", () => {
  it("regroupe les erreurs qui ne diffèrent que par des nombres ou identifiants", () => {
    const a = fingerprintError("Error", "Mission 42 introuvable", "Error\n    at f (a.ts:1:2)");
    const b = fingerprintError("Error", "Mission 43 introuvable", "Error\n    at f (a.ts:9:9)");
    expect(a).toBe(b);
  });

  it("distingue des erreurs différentes", () => {
    expect(fingerprintError("Error", "a")).not.toBe(fingerprintError("TypeError", "a"));
    expect(fingerprintError("Error", "a")).not.toBe(fingerprintError("Error", "b"));
  });
});
