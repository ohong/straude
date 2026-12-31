import { defineConfig } from "tsup";
import pkg from "./package.json" with { type: "json" };

const externals = Object.keys(pkg.dependencies ?? {}).filter(
  (name) => name !== "@straude/shared",
);

export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  splitting: true,
  sourcemap: true,
  shims: false,
  dts: false,
  external: externals,
  noExternal: ["@straude/shared"],
});
