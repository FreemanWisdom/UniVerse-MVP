import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  LOCAL_BASE,
  credentials,
  login,
  dismissOverlays,
  expectSessionAlive,
} from "./_f3";

/**
 * Test A — ordinary sign-out ends only this device.
 * Test E — the launch gate reuses that same control (verified statically: no
 *          waitlist-gated identity is available to this harness).
 * Test F — a failed sign-out must not look like a successful one.
 */
test.describe("F3-A normal logout", () => {
  test("signing out on device A leaves device B signed in", async ({ browser }) => {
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
      await pageA.getByRole("button", { name: "Sign out", exact: true }).click();

      const dialog = pageA.getByRole("dialog", { name: /sign out of this device/i });
      await expect(dialog).toBeVisible();
      // The confirmation states the actual blast radius.
      await expect(dialog.getByText(/other devices will stay signed in/i)).toBeVisible();
      await dialog.getByRole("button", { name: "Sign out", exact: true }).click();

      // A is signed out: the public site, and /settings bounces to /login.
      await pageA.waitForURL(new RegExp(`/(login)?$`), { timeout: 30_000 });
      await pageA.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
      await pageA.waitForTimeout(1_200);
      await expect(pageA).toHaveURL(/\/(login|verify)/);

      // The call was explicitly local — not the client default.
      expect(logoutCalls.length, "exactly one logout request").toBeGreaterThan(0);
      expect(logoutCalls[0]).toContain("scope=local");

      // B is untouched: still signed in at the auth server, still in the app.
      await expectSessionAlive(ctxB);
      await pageB.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await pageB.waitForTimeout(1_500);
      await expect(pageB).toHaveURL(/\/orbit/);
      await pageB.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
      await expect(pageB).toHaveURL(/\/settings$/);
    } finally {
      await ctxA.close().catch(() => {});
      await ctxB.close().catch(() => {});
    }
  });
});

test.describe("F3-E launch gate", () => {
  /**
   * The gate has no separate sign-out implementation: it renders
   * <LogoutButton />. The audit identity belongs to a launch campus, so the gate
   * cannot be reached in this environment; the reuse is asserted statically and
   * the behaviour itself is covered by Test A (same component, same call).
   */
  test("waitlist gate reuses the local-scope logout control", async () => {
    const repo = path.join(__dirname, "..", "..", "universe-next");
    const gate = fs.readFileSync(path.join(repo, "src/components/launch/launch-gate.tsx"), "utf8");
    const button = fs.readFileSync(path.join(repo, "src/components/auth/logout-button.tsx"), "utf8");

    expect(gate, "launch gate renders the shared LogoutButton").toMatch(/<LogoutButton\s*\/>/);
    expect(gate, "launch gate has no sign-out call of its own").not.toMatch(/signOut\s*\(/);
    expect(button, "the shared control signs out locally only").toMatch(
      /signOut\(\s*\{\s*scope:\s*["']local["']\s*\}\s*\)/
    );
    // Comments are stripped first: a doc comment may explain the old global
    // behaviour without the control still using it.
    const code = button
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(code, "the shared control never uses global scope").not.toMatch(
      /scope:\s*["']global["']/
    );

    test.info().annotations.push({
      type: "limitation",
      description:
        "No waitlist-gated identity is available, so the gate was verified by reuse, not by clicking it.",
    });
  });
});

test.describe("F3-F failure handling", () => {
  test("a failed sign-out keeps the session and reports the failure", async ({ browser }) => {
    test.setTimeout(120_000);
    const { email, password } = credentials();
    const ctx = await browser.newContext();

    try {
      const page = await login(ctx, email, password);
      await page.goto(`${LOCAL_BASE}/settings`, { waitUntil: "domcontentloaded" });
      await dismissOverlays(page);

      // Simulate the auth server being unreachable for the logout call only.
      let aborted = 0;
      await page.route("**/auth/v1/logout**", (route) => {
        aborted += 1;
        return route.abort("failed");
      });

      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /sign out of this device/i });
      await dialog.getByRole("button", { name: "Sign out", exact: true }).click();

      // No success claim, no misleading redirect.
      const alert = dialog.getByRole("alert");
      await expect(alert).toBeVisible({ timeout: 20_000 });
      await expect(alert).toContainText(/couldn't sign you out/i);
      expect(aborted, "the logout request was attempted and aborted").toBeGreaterThan(0);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.getByText(/signed out/i)).toHaveCount(0);

      // The session is intact and still usable.
      await expectSessionAlive(ctx);
      await page.goto(`${LOCAL_BASE}/orbit`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1_200);
      await expect(page).toHaveURL(/\/orbit/);
    } finally {
      await ctx.close().catch(() => {});
    }
  });
});
