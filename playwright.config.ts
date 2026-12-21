import { defineConfig, devices } from "@playwright/test";

process.env.HUB_DB_PATH ??= ".data/hub-test.db";
const EXTERNAL_BASE_URL = process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: EXTERNAL_BASE_URL ?? "http://localhost:3010",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
