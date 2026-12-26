import { defineConfig } from "tsup";

// Compile le connecteur (Primeo Link) en un seul fichier JavaScript, paquets @primeo/* inclus.
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: [/^@primeo\//],
});
