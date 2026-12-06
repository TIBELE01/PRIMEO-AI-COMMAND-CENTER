import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(__dirname, "../../../apps/web/src/app");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name === "page.tsx" ? [path] : [];
  });
}

describe("pages serveur → composants client", () => {
  it("ne transmettent pas de fonction anonyme enveloppant une action (non sérialisable)", () => {
    // Seules les actions serveur (éventuellement `.bind`) peuvent traverser la frontière : une fonction
    // anonyme plante le rendu en production (« Functions cannot be passed directly to Client Components »).
    const offenders = pages(APP).filter((file) =>
      /=>\s*[A-Za-z]+Action\(/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
