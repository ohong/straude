import { defineConfig, devices } from "@playwright/test";

const parsedPort = Number(process.env.PLAYWRIGHT_PORT);
const port = Number.isInteger(parsedPort) && parsedPort > 0
  ? parsedPort
  : process.env.CI
    ? 3000
    : 3099;
const globalStateSpecs = ["**/public-stats-freshness.spec.ts", "**/analytics-consent.spec.ts"];
const useDevServer = process.env.PLAYWRIGHT_USE_DEV_SERVER === "1";
const skipBuild = process.env.PLAYWRIGHT_SKIP_BUILD === "1";

export default defineConfig({
  testDir: "./e2e",
  testIgnore: "**/perf/**",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 2 : 1,
  reporter: "html",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: useDevServer
      ? `bun run dev --port ${port}`
      : process.env.CI || skipBuild
      ? `bun run start -p ${port}`
      : `bun run build && bun run start -p ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: useDevServer && !process.env.CI,
    timeout: useDevServer || skipBuild ? 60_000 : 240_000,
  },
  projects: [
    {
      name: "mobile-webkit",
      use: { ...devices["iPhone 13"], browserName: "webkit" },
      grep: /@mobile-journey/,
    },
    {
      name: "chromium",
      testIgnore: ["**/perf/**", ...globalStateSpecs],
      use: { browserName: "chromium" },
    },
    {
      // These cases assert global snapshot totals or the absence of all analytics traffic.
      name: "global-state",
      testMatch: globalStateSpecs,
      workers: 1,
      dependencies: process.env.CI ? ["chromium", "mobile-webkit"] : [],
      use: { browserName: "chromium" },
    },
  ],
});
