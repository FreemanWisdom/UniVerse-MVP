import { test, expect } from "@playwright/test";
import {
  LOCAL_BASE,
  login,
  dismissOverlays,
  expectSessionAlive,
  expectSessionRevoked,
  createDisposableIdentity,
  deleteDisposableIdentity,
} from "./_f3";

/**
 * Test C — recovery/reset must revoke OTHER devices and keep the recovery
 * session alive until the flow finishes, without leaning on a global sign-out.
 *
 * A real emailed recovery link is not reachable from this environment (no
 * mailbox, and no way to mint a recovery token without one). The reset form
 * itself is therefore opened from an existing session, which is a supported
 * state of the same component: the submit path, the revocation call and the
 * closing sign-out are identical. The link-exchange branch is NOT exercised —
 * that limitation is reported rather than hidden.
 */
test.describe("F3-C password recovery", () => {
  test("reset revokes the other device and keeps this session signed in", async ({ browser }) => {
    test.setTimeout(300_000);
    const identity = await createDisposableIdentity("cc-f3-rst");
    const newPassword = `F3reset-${Date.now()}-Cc3`;

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();

    try {
      const pageA = await login(ctxA, identity.email, identity.password);
      const pageB = await login(ctxB, identity.email, identity.password);

      const logoutCalls: string[] = [];
      pageA.on("request", (request) => {
        if (request.url().includes("/auth/v1/logout")) logoutCalls.push(request.url());
      });

      await pageA.goto(`${LOCAL_BASE}/reset-password`, { waitUntil: "domcontentloaded" });
      await dismissOverlays(pageA);
      await expect(pageA.locator("#new-password")).toBeVisible({ timeout: 20_000 });

      await pageA.locator("#new-password").fill(newPassword);
      await pageA.locator("#confirm-password").fill(newPassword);
      await pageA.getByRole("button", { name: /save new password/i }).click();

      // Success copy states what happened to the other devices.
      await expect(pageA.getByText(/other devices have been signed out/i)).toBeVisible({
        timeout: 30_000,
      });

      // The recovery session survives the revocation step...
      await expectSessionAlive(ctxA);

      // ...and survives the flow itself: the user lands in the app, signed in.
      await expect(pageA).toHaveURL(/\/orbit/, { timeout: 45_000 });
      await pageA.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await expect(pageA).toHaveURL(/\/orbit/);

      // The other device is revoked.
      await expectSessionRevoked(ctxB);

      // Exactly one revocation call: `others`. No global, and no local
      // sign-out of the device the user is now using.
      expect(logoutCalls.some((u) => u.includes("scope=others"))).toBe(true);
      expect(logoutCalls.some((u) => u.includes("scope=global")), "recovery must not use a global sign-out").toBe(false);
      expect(logoutCalls.some((u) => u.includes("scope=local")), "recovery must keep the current session").toBe(false);

      await pageA.screenshot({ path: "audit-results/screenshots/F3-C-recovery.png", fullPage: true }).catch(() => {});
    } finally {
      await ctxA.close().catch(() => {});
      await ctxB.close().catch(() => {});
      await deleteDisposableIdentity(identity);
    }
  });
});
