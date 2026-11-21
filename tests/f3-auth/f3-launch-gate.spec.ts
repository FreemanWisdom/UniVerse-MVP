import { test, expect } from "@playwright/test";
import {
  LOCAL_BASE,
  createDisposableIdentity,
  deleteDisposableIdentity,
  login,
  expectSessionAlive,
  } from "./_f3";

/** A campus outside the five launch schools, so the waitlist gate renders. */
const GATED_CAMPUS = "Abia State University (ABSU)";

/**
 * Test I — the waitlist/launch gate, clicked for real.
 *
 * The gated identity is created for this test only and deleted afterwards. The
 * gate has no sign-out of its own: it renders the same LogoutButton used in
 * Settings, which is exactly what this test proves by driving it.
 */
test.describe("F3-I launch gate logout", () => {
  test("confirming logout on the gate ends this device and leaves the other session alone", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const identity = await createDisposableIdentity("cc-f3-gate", GATED_CAMPUS);

    const ctxThis = await browser.newContext();
    const ctxOther = await browser.newContext();

    try {
      const page = await login(ctxThis, identity.email, identity.password);

      // The gate, not the app.
      await expect(page.getByText(/waitlist|launching soon/i).first()).toBeVisible({
        timeout: 30_000,
      });
      for (const route of ["/orbit", "/study", "/chat"]) {
        await page.goto(`${LOCAL_BASE}${route}`, { waitUntil: "domcontentloaded" });
        await expect(page.getByText(/waitlist|launching soon/i).first()).toBeVisible();
      }

      // A second live session for the same student.
      const otherPage = await login(ctxOther, identity.email, identity.password);

      const logoutCalls: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/auth/v1/logout")) logoutCalls.push(request.url());
      });

      await page.getByRole("button", { name: "Sign out", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: /sign out of this device/i });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/other devices will stay signed in/i)).toBeVisible();

      await dialog.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.waitForURL(/\/(login|)$/, { timeout: 30_000 });

      // Scope was local, and this device really is out.
      expect(logoutCalls.length).toBeGreaterThan(0);
      expect(logoutCalls[0]).toContain("scope=local");
      await page.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/(login|verify)/);

      await page
        .screenshot({ path: "audit-results/screenshots/F3-I-launch-gate-logout.png", fullPage: true })
        .catch(() => {});

      // The other session is untouched.
      await expectSessionAlive(ctxOther);
      await otherPage.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await expect(otherPage).toHaveURL(/\/orbit/);
      await expect(otherPage.getByText(/waitlist|launching soon/i).first()).toBeVisible();

      test.info().annotations.push({
        type: "gate-copy",
        description: `gated campus used: ${GATED_CAMPUS}`,
      });
    } finally {
      await ctxThis.close();
      await ctxOther.close();
      await deleteDisposableIdentity(identity);
    }
  });
});
