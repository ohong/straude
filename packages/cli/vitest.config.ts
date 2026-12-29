import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    globalSetup: ["./__tests__/e2e/setup.ts"],
    include: ["src/**/*.test.ts", "__tests__/**/*.test.ts"],
    // Cap local fork workers so concurrent agent/dev runs do not starve worker startup.
    maxWorkers: process.env.CI ? undefined : "50%",
    // Bound simultaneous Node children in the local binary smoke tests.
    maxConcurrency: process.env.CI ? undefined : 2,
  },
});
