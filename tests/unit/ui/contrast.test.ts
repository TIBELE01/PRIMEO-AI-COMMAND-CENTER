import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  resolve(import.meta.dirname, "../../../packages/ui/design-system/theme.css"),
  "utf8",
);

/** Extrait les variables `--pm-*` d'un bloc CSS dont le sélecteur est donné. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`Bloc introuvable : ${selector}`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/--pm-([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!]),
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/** Paires texte / fond utilisées par les composants, avec le ratio minimal WCAG AA (4,5 pour le texte courant). */
const PAIRS: Array<[string, string, number]> = [
  ["ink", "canvas", 4.5],
  ["ink", "surface", 4.5],
  ["muted", "surface", 4.5],
  ["muted", "canvas", 4.5],
  ["subtle", "surface", 4.5],
  ["subtle", "surface-muted", 4.5],
  ["brand-ink", "surface", 4.5],
  ["brand-ink", "brand-soft", 4.5],
  ["on-brand", "brand", 4.5],
  ["danger-ink", "surface", 4.5],
  ["danger-ink", "danger-soft", 4.5],
  ["success-ink", "success-soft", 4.5],
  ["warning-ink", "warning-soft", 4.5],
  ["accent-ink", "accent-soft", 4.5],
];

describe.each([
  ["clair", ":root"],
  ["sombre", ':root[data-theme="dark"]'],
])("contrastes WCAG AA — thème %s", (_name, selector) => {
  const light = tokens(":root");
  const theme = selector === ":root" ? light : { ...light, ...tokens(selector) };

  it.each(PAIRS)("%s sur %s ≥ %f", (foreground, background, minimum) => {
    const value = ratio(theme[foreground]!, theme[background]!);
    expect(
      value,
      `${foreground} (${theme[foreground]}) sur ${background} (${theme[background]}) = ${value.toFixed(2)}`,
    ).toBeGreaterThanOrEqual(minimum);
  });
});

describe("bouton danger", () => {
  it("texte blanc sur #D41313 et #B11010 ≥ 4,5", () => {
    expect(ratio("#ffffff", "#d41313")).toBeGreaterThanOrEqual(4.5);
    expect(ratio("#ffffff", "#b11010")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("le thème sombre automatique reste identique au thème sombre forcé", () => {
  it("mêmes valeurs dans les deux blocs", () => {
    expect(tokens(':root:not([data-theme="light"])')).toEqual(tokens(':root[data-theme="dark"]'));
  });
});
