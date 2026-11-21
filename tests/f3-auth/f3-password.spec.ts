import { test, expect } from "@playwright/test";
import {
  LOCAL_BASE,
  login,
  dismissOverlays,
  expectSessionAlive,
  expectSessionRevoked,
  refreshTokenOf,
  refreshStatus,
  createDisposableIdentity,
  deleteDisposableIdentity,
} from "./_f3";

/**
 * Test B — a password change from Settings must revoke OTHER devices and keep
 * the device that made the change signed in.
 *
 * Runs on a throwaway identity, never on the standing audit account: a
 * mid-test failure must not leave a live password nobody knows.
 */
test.describe("F3-B password change", () => {
  test("keeps this device and revokes the other", async ({ browser }) => {
    test.setTimeout(180_000);
    const identity = await createDisposableIdentity("cc-f3-pwd");
    const temporary = `F3new-${Date.now()}-Bb2`;
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();

    try {
      const pageA = await test.step("sign in on two devices", async () => {
        const a = await login(ctxA, identity.email, identity.password);
        await login(ctxB, identity.email, identity.password);
        return a;
      });

      await test.step("change the password from device A", async () => {
        await pageA.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
        await dismissOverlays(pageA);
        await pageA.getByRole("button", { name: "Change", exact: true }).click();
        await pageA.locator("#new-password").fill(temporary);
        await pageA.locator("#confirm-password").fill(temporary);
        await pageA.getByRole("button", { name: /update password/i }).click();
        await expect(pageA.getByText(/your other devices have been signed out/i)).toBeVisible({
          timeout: 30_000,
        });
      });

      await test.step("device A keeps its session", async () => {
        await expectSessionAlive(ctxA);
        await pageA.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
        await pageA.waitForTimeout(1_000);
        await expect(pageA).toHaveURL(/\/orbit/);
        await pageA.screenshot({ path: "audit-results/screenshots/F3-B-password.png", fullPage: true });
      });

      await test.step("device B's session is revoked", async () => {
        await expectSessionRevoked(ctxB);
        await ctxB.pages()[0].goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
        await ctxB.pages()[0].waitForTimeout(1_800);
        await expect(ctxB.pages()[0]).toHaveURL(/\/(login|verify)/);
      });

      await test.step("control: the probe says 200 for a healthy session", async () => {
        const ctxControl = await browser.newContext();
        try {
          await login(ctxControl, identity.email, temporary);
          const token = await refreshTokenOf(ctxControl);
          expect(token, "a live session exposes a refresh token").toBeTruthy();
          expect(await refreshStatus(ctxControl, token!)).toBe(200);
        } finally {
          await ctxControl.close();
        }
      });
    } finally {
      await ctxA.close().catch(() => {});
      await ctxB.close().catch(() => {});
      await deleteDisposableIdentity(identity).catch(() => {});
    }
  });
});
