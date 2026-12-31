import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["__tests__/runtime/**/*.test.{ts,tsx}"],
    maxWorkers: process.env.CI ? undefined : "50%",
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
