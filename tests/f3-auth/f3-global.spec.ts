import { test, expect } from "@playwright/test";
import {
  LOCAL_BASE,
  credentials,
  login,
  dismissOverlays,
  expectSessionRevoked,
  isSignedOut,
} from "./_f3";

/**
 * Test D — explicit global logout.
 *
 * Runs in its OWN project, after every other F3 spec, because it ends every
 * session on the account by design. The identity is the standing disposable
 * audit account; nothing is left signed in afterwards.
 */
test.describe("F3-D global logout", () => {
  test("'Sign out of all devices' signs out this device and revokes the other", async ({ browser }) => {
    test.setTimeout(180_000);
    const { email, password } = credentials();
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();

    try {
      const pageA = await login(ctxA, email, password);
      const pageB = await login(ctxB, email, password);

      const logoutCalls: string[] = [];
      pageA.on("request", (request) => {
        if (request.url().includes("/auth/v1/logout")) logoutCalls.push(request.url());
      });

      await pageA.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
      await dismissOverlays(pageA);

      // The action is present and clearly separate from ordinary sign-out.
      await expect(pageA.getByText("Sign out of all devices", { exact: true })).toBeVisible();
      await pageA.getByRole("button", { name: "Sign out everywhere", exact: true }).click();

      const dialog = pageA.getByRole("dialog", { name: /sign out of all devices/i });
      await expect(dialog).toBeVisible();

      // The confirmation has to state the real blast radius, including this device.
      await expect(dialog).toContainText(/every UniVerse session on your account/i);
      await expect(dialog).toContainText(/including this browser/i);

      await dialog.getByRole("button", { name: "Sign out everywhere", exact: true }).click();

      // Success is communicated, then the user lands on the public site.
      await expect(pageA.getByText("Signed out everywhere")).toBeVisible({ timeout: 30_000 });
      await expect(pageA).toHaveURL(new RegExp(`^${LOCAL_BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?$`), {
        timeout: 30_000,
      });

      // Explicit global scope, not the local default.
      expect(logoutCalls.length, "one logout request").toBeGreaterThan(0);
      expect(logoutCalls[0]).toContain("scope=global");

      // This device is signed out and cannot get back in without credentials.
      await pageA.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
      await pageA.waitForTimeout(1_200);
      expect(await isSignedOut(pageA), "device A is signed out").toBe(true);

      // The other device's refresh-token session is gone.
      await expectSessionRevoked(ctxB);
      await pageB.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await pageB.waitForTimeout(1_800);
      expect(await isSignedOut(pageB), "device B can no longer use the app").toBe(true);

      await pageA.screenshot({ path: "audit-results/screenshots/F3-D-global-logout.png", fullPage: true });
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
