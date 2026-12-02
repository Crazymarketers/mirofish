import { defineConfig, devices } from "@playwright/test";
import { baseURL } from "./e2e/support/env";

/**
 * End-to-end tests: the real app (`next dev`) against a throwaway local database that is rebuilt on every
 * run. Run with `npm run e2e`. Never point this at a shared or production database.
 */
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/e2e",
  // One story, in order: each role's steps build on the last, so the run is serial on one worker.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "test-results/e2e-report" }]] : "list",
  use: { baseURL, trace: "off", screenshot: "only-on-failure", ...devices["Desktop Chrome"] },
  webServer: {
    command: "npx tsx e2e/support/start-server.ts",
    url: `${baseURL}/sign-in`,
    timeout: 240_000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  },
});
