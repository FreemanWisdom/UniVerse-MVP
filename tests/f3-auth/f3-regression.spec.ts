import { test, expect } from "@playwright/test";
import { LOCAL_BASE, credentials, login, dismissOverlays } from "./_f3";

/**
 * Test G — regressions around the auth surfaces this change touched.
 * Non-destructive: nothing is signed out, no password is changed.
 * F1 and F2 keep their own suites (f1-local / f2-local), which are run
 * alongside this one for the formal regression evidence.
 */
test.describe("F3-G auth regressions", () => {
  test("signed-out auth pages still render", async ({ page }) => {
    await page.goto(`${LOCAL_BASE}/login`, { waitUntil: "domcontentloaded" });
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toBeVisible();

    await page.goto(`${LOCAL_BASE}/signup`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#signup-email, input[type='email']").first()).toBeVisible();

    await page.goto(`${LOCAL_BASE}/forgot-password`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("input[type='email']").first()).toBeVisible();
  });

  test("settings keeps both session actions and the confirm modal can be cancelled", async ({ browser }) => {
    test.setTimeout(120_000);
    const { email, password } = credentials();
    const ctx = await browser.newContext();
    try {
      const page = await login(ctx, email, password);
      await page.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
      await dismissOverlays(page);

      // Ordinary sign-out is still there, and the security action is separate.
      await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Sign out everywhere", exact: true })).toBeVisible();
      await expect(page.getByText("Change password")).toBeVisible();

      // Escape cancels the confirmation without ending the session.
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /sign out of this device/i });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);

      // Still signed in afterwards.
      await page.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/orbit/);

      // This device is primed as "tour already seen", so it must stay quiet.
      await expect(
        page.getByRole("dialog", { name: /welcome to universe icos/i })
      ).toHaveCount(0);
    } finally {
      await ctx.close();
    }

    // F1 regression on a genuinely fresh device: the tour still presents
    // itself and is still skippable. Deliberately NOT primed.
    const fresh = await browser.newContext();
    try {
      const page = await fresh.newPage();
      await page.goto(`${LOCAL_BASE}/login`, { waitUntil: "domcontentloaded" });
      await page.fill('input[type="email"]', email);
      await page.fill('input[type="password"]', password);
      await page.click('button[type="submit"]');
      await page.waitForURL(/\/orbit/, { timeout: 30_000 });

      const tour = page.getByRole("dialog", { name: /welcome to universe icos/i });
      await expect(tour).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "Skip" }).click();
      await expect(tour).toHaveCount(0);
    } finally {
      await fresh.close();
    }
  });
});
