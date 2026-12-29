import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["__tests__/runtime/**/*.test.{ts,tsx}"],
    // Reuse transforms locally. Every test still runs in its own isolated file environment.
    experimental: { fsModuleCache: !process.env.CI },
    // Cap local fork workers so concurrent agent/dev runs do not starve worker startup.
    maxWorkers: process.env.CI ? undefined : "50%",
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
