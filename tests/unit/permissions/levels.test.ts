import { resolveLevel } from "@primeo/agent-system";
import { describe, expect, it } from "vitest";

describe("P61 — niveaux de permission", () => {
  it("lecture : autonome par nature, quel que soit le niveau accordé", () => {
    expect(resolveLevel({ effect: "read" }, { authorizationLevel: 3 })).toMatchObject({
      level: 1,
      gate: "execute",
      source: "read_only",
    });
  });

  it("écriture : le niveau accordé s'applique, 1 exécute, 2 et 3 exigent une validation", () => {
    expect(resolveLevel({ effect: "write" }, { authorizationLevel: 1 })).toMatchObject({
      level: 1,
      gate: "execute",
      requiresJustification: false,
    });
    expect(resolveLevel({ effect: "write" }, { authorizationLevel: 2 })).toMatchObject({
      level: 2,
      gate: "approval",
      requiresJustification: false,
    });
    expect(resolveLevel({ effect: "write" }, { authorizationLevel: 3 })).toMatchObject({
      level: 3,
      gate: "approval",
      requiresJustification: true,
    });
  });

  it("le plancher de l'outil relève toujours le niveau, jamais l'inverse", () => {
    expect(resolveLevel({ effect: "write", minLevel: 2 }, { authorizationLevel: 1 })).toMatchObject(
      { level: 2, gate: "approval", source: "tool_floor" },
    );
    expect(resolveLevel({ effect: "write", minLevel: 2 }, { authorizationLevel: 3 }).level).toBe(3);
    expect(resolveLevel({ effect: "write", minLevel: 3 }, { authorizationLevel: 1 }).level).toBe(3);
  });
});
