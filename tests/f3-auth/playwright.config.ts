import { defineConfig, devices } from "@playwright/test";
import fs from "node:fs";

/**
 * F3 session-scope suite (auth: local / others / global).
 *
 * Runs against a LOCAL build of the app, never against production. The suite
 * creates its own throwaway identities (cc-f3-*) and deletes them again; see
 * README.md before running anything.
 *
 * Credentials come from the environment. AUDIT_ENV_FILE may point at a file
 * holding AUDIT_* / SUPABASE_TOKEN entries; that file lives outside this
 * repository and is never committed. Values are never logged.
 */
function loadAuditEnv() {
  const file = process.env.AUDIT_ENV_FILE;
  if (!file) return;
  try {
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^(AUDIT_[A-Z0-9_]+)=(.*)$/);
      if (!m) continue;
      if (process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {
    // no env file: tests fail loudly on the missing variables instead
  }
}
loadAuditEnv();

export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  reporter: [["list"]],
  // Sweeps any cc-f3-* identity left behind by a killed run.
  globalTeardown: "./f3-teardown.ts",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    baseURL: process.env.AUDIT_LOCAL_URL || "http://localhost:3000",
    storageState: { cookies: [], origins: [] },
    trace: "retain-on-failure",
  },
  projects: [
    {
      // Port 3000 by default: it is the only localhost origin in Supabase's
      // redirect allow-list, which the email-recovery test depends on.
      name: "f3-local",
      testMatch: /f3-(sessions|password|recovery|recovery-email|launch-gate|regression)\.spec\.ts/,
      testIgnore: /f3-global/,
    },
    {
      // Global logout is destructive: it runs last and never shares the
      // account's session with a later project.
      name: "f3-global-local",
      testMatch: /f3-global\.spec\.ts/,
      dependencies: ["f3-local"],
    },
  ],
});
