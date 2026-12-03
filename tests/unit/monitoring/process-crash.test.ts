import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const fixture = resolve(import.meta.dirname, "fixtures/crash.ts");

function run(mode: string) {
  return spawnSync("pnpm", ["exec", "tsx", fixture, mode], { encoding: "utf8", timeout: 20_000 });
}

describe("crash réel d'un processus", () => {
  it.each([
    ["exception", "plantage réel"],
    ["rejection", "rejet réel"],
  ])(
    "une %s non gérée est journalisée en fatal, sans secret, et le processus s'arrête (code 1)",
    (mode, text) => {
      const result = run(mode);
      expect(result.status).toBe(1);
      expect(result.stdout).not.toContain("survécu");
      expect(result.stdout).not.toContain("sb_secret_" + "abcdefghijklmnop123456");
      const lines = result.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const fatal = lines.filter((line) => line.level === "fatal");
      expect(fatal.length).toBeGreaterThan(0);
      expect(JSON.stringify(fatal)).toContain(text);
    },
    30_000,
  );
});
