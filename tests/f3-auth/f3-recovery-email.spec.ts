import { test, expect } from "@playwright/test";
import {
  LOCAL_BASE,
  createDisposableIdentity,
  deleteDisposableIdentity,
  emailHtml,
  linksIn,
  login,
  expectSessionAlive,
  expectSessionRevoked,
  waitForEmail,
} from "./_f3";

/**
 * Test H — the real emailed recovery journey.
 *
 * What is genuinely exercised: Supabase generates the recovery token, sends the
 * mail through the project's Resend SMTP relay, the message is retrieved from
 * the provider's record of it, and the real single-use link is opened in a
 * clean browser and exchanged for a recovery session. The password update,
 * the `scope: "others"` revocation and the preserved recovery session are then
 * asserted end to end.
 *
 * What is NOT proven here: arrival in a human mailbox. The fixture domain has
 * no inbox, so Resend reports `sent`/`delivery_delayed` rather than a mailbox
 * delivery receipt. That limitation is recorded, not papered over.
 */
test.describe("F3-H email recovery", () => {
  test("a tampered recovery token is rejected safely", async ({ page }) => {
    test.setTimeout(120_000);
    // No mail needed: GoTrue is asked to verify a token that cannot exist.
    await page.goto(
      `${LOCAL_BASE}/reset-password?token_hash=invalid-token-for-f3&type=recovery`,
      { waitUntil: "domcontentloaded" }
    );
    await page.waitForTimeout(4_000);
    await expect(page.getByText(/expired or is invalid/i).first()).toBeVisible({
      timeout: 20_000,
    });
    // No usable form is exposed to the visitor.
    await expect(page.locator("#new-password")).toHaveCount(0);
  });

  test("the real recovery email link updates the password, revokes other devices and keeps this one", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const identity = await createDisposableIdentity("cc-f3-mail");
    const newPassword = `F3mail-${Date.now()}-Dd4`;

    const ctxOld = await browser.newContext();
    const ctxRecovery = await browser.newContext();

    try {
      // A session that must be revoked: the "old device".
      await login(ctxOld, identity.email, identity.password);

      // Request the mail from the app's own forgot-password form, so the
      // redirect target is the local build.
      const requester = await ctxRecovery.newPage();
      await requester.goto(`${LOCAL_BASE}/forgot-password`, { waitUntil: "domcontentloaded" });
      await requester.fill('input[type="email"]', identity.email);
      await requester.click('button[type="submit"]');

      const mail = await waitForEmail(identity.email, /reset your password/i);
      expect(mail.subject, "the recovery email was generated").toMatch(/reset your password/i);

      const html = await emailHtml(mail.id);
      const verifyLink = linksIn(html).find((u) => /\/auth\/v1\/verify/.test(u) && /type=recovery/.test(u));
      expect(verifyLink, "the message carries a recovery verify link").toBeTruthy();

      test.info().annotations.push({
        type: "mail-delivery",
        description: `Resend last_event for the recovery message: ${mail.lastEvent ?? "unknown"} (no human inbox exists for the fixture domain)`,
      });

      // Open the real link in a clean context: GoTrue verifies the token and
      // redirects into the app carrying the recovery session.
      const recoveryPage = await ctxRecovery.newPage();
      await recoveryPage.goto(verifyLink!, { waitUntil: "domcontentloaded" });
      await recoveryPage.waitForURL(/\/reset-password|#access_token|error=/, { timeout: 45_000 });
      const form = recoveryPage.locator("#new-password");
      await expect(form, "the reset form accepts a real recovery token").toBeVisible({
        timeout: 45_000,
      });

      await form.fill(newPassword);
      await recoveryPage.locator("#confirm-password").fill(newPassword);
      await recoveryPage.getByRole("button", { name: /save new password/i }).click();

      await expect(
        recoveryPage.getByRole("status").getByText(/other devices have been signed out/i)
      ).toBeVisible({ timeout: 45_000 });

      // The recovery session survives and the app takes the user into it.
      await recoveryPage.waitForURL(/\/orbit/, { timeout: 45_000 });
      await expect(recoveryPage).toHaveURL(/\/orbit/);
      await expectSessionAlive(ctxRecovery);
      await recoveryPage
        .screenshot({ path: "audit-results/screenshots/F3-H-email-recovery.png", fullPage: true })
        .catch(() => {});

      // The older device is revoked.
      await expectSessionRevoked(ctxOld);
      await ctxOld.pages()[0].goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await expect(ctxOld.pages()[0]).toHaveURL(/\/(login|verify)/);

      // A used link is single-use: replaying it must land on the safe state.
      const replay = await browser.newContext();
      try {
        const page = await replay.newPage();
        await page.goto(verifyLink!, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(4_000);
        const expiredCopy = page.getByText(/expired or is invalid/i);
        const atForm = page.locator("#new-password");
        const stillOnOrbit = /\/orbit/.test(page.url());
        expect(
          (await expiredCopy.count()) > 0 || (await atForm.count()) === 0 || stillOnOrbit,
          "a replayed recovery link never reaches the password form"
        ).toBe(true);
      } finally {
        await replay.close();
      }
    } finally {
      await ctxOld.close();
      await ctxRecovery.close();
      await deleteDisposableIdentity(identity);
    }
  });
});
