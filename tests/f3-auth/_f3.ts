import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";

/**
 * Shared helpers for the F3 session-termination suite.
 *
 * Rules honoured here:
 *  - credentials come from the audit env (never hardcoded, never printed);
 *  - refresh tokens are read from the browser's own cookies and are never
 *    logged — only the numeric HTTP status of the token endpoint is reported;
 *  - every context logs in through the real UI, so the tests exercise the
 *    same code path a student does.
 */

// Port 3000 by default: it is the only localhost origin in Supabase's redirect
// allow-list, which the email-recovery test depends on. Override with
// AUDIT_LOCAL_URL when the local server runs elsewhere.
export const LOCAL_BASE = process.env.AUDIT_LOCAL_URL || "http://localhost:3000";

export function credentials(): { email: string; password: string } {
  const email = process.env.AUDIT_STUDENT_A_EMAIL;
  const password = process.env.AUDIT_STUDENT_A_PASSWORD;
  if (!email || !password) {
    throw new Error("AUDIT_STUDENT_A_EMAIL / AUDIT_STUDENT_A_PASSWORD are required for F3");
  }
  return { email, password };
}

/** Public Supabase config, read from the app's own local env file. */
export function supabasePublic(): { url: string; anonKey: string } {
  const candidates = [
    process.env.F3_APP_ENV_FILE,
    path.join(__dirname, "..", "..", ".env.local"),
  ].filter(Boolean) as string[];

  for (const file of candidates) {
    try {
      const text = fs.readFileSync(file, "utf8");
      const read = (key: string) => {
        const m = text.match(new RegExp(`^${key}=(.*)$`, "m"));
        return m ? m[1].trim().replace(/^['"]|['"]$/g, "") : undefined;
      };
      const url = read("NEXT_PUBLIC_SUPABASE_URL");
      const anonKey = read("NEXT_PUBLIC_SUPABASE_ANON_KEY");
      if (url && anonKey) return { url, anonKey };
    } catch {
      // try the next candidate
    }
  }
  throw new Error("Could not read NEXT_PUBLIC_SUPABASE_URL / ANON_KEY for token assertions");
}

/** Signs a context in through the real form and clears first-run overlays. */
export async function login(context: BrowserContext, email: string, password: string): Promise<Page> {
  await primeDevice(context);
  const page = await context.newPage();
  await page.goto(`${LOCAL_BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button[type="submit"]');
  try {
    await page.waitForURL(/\/orbit/, { timeout: 45_000 });
  } catch (error) {
    // Surface the form's own message: "rate limited" and "wrong password" are
    // very different problems and the default timeout hides which one it is.
    const visible = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
    throw new Error(
      `Sign-in did not reach /orbit (url=${page.url()}). Page said: ${visible || "<nothing>"}. ` +
        `Cause: ${(error as Error).message}`
    );
  }
  await dismissOverlays(page);
  return page;
}

/**
 * Pre-marks the device so the F1 tour and the F2 install invitation never
 * appear. Session behaviour is what this suite measures; those overlays have
 * their own suites, and letting them race the click targets here only
 * produces flakes.
 */
export async function primeDevice(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("universe-tour-version", "2");
      localStorage.setItem("universe-install-snooze-v1", String(Date.now() + 7 * 24 * 60 * 60 * 1000));
    } catch {
      /* storage unavailable: dismissOverlays still handles the dialogs */
    }
  });
}

/**
 * Clears the onboarding tour and install invitation. Both are dialogs with
 * their own dismissal affordances and both respond to Escape.
 */
export async function dismissOverlays(page: Page): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const dialog = page.locator('[role="dialog"]').first();
    if (!(await dialog.count().catch(() => 0))) return;
    if (!(await dialog.isVisible().catch(() => false))) return;
    const closer = dialog
      .getByRole("button", { name: /skip|not now|later|got it|close|dismiss/i })
      .first();
    if (await closer.count().catch(() => 0)) {
      await closer.click({ timeout: 5_000 }).catch(() => {});
    } else {
      await page.keyboard.press("Escape");
    }
    await page.waitForTimeout(450);
  }
}

/** True when the page looks like the signed-out state. */
export async function isSignedOut(page: Page): Promise<boolean> {
  const url = page.url();
  if (/\/login|\/verify/.test(url)) return true;
  return (await page.locator('input[type="password"]').count()) > 0;
}

/**
 * Reads the session's refresh token out of the browser's own auth cookies
 * (the SSR client stores the session chunked in `sb-<ref>-auth-token.<n>`).
 * The value is returned to the caller and never written to output.
 */
export async function refreshTokenOf(context: BrowserContext): Promise<string | null> {
  const cookies = await context.cookies(LOCAL_BASE);
  const chunks = cookies
    .filter((c) => /auth-token/.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  if (!chunks.length) return null;

  const joined = chunks.map((c) => c.value).join("");
  const raw = joined.startsWith("base64-")
    ? Buffer.from(joined.slice("base64-".length), "base64").toString("utf8")
    : decodeURIComponent(joined);

  try {
    let parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) parsed = parsed[0];
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
    const session = parsed as { refresh_token?: string };
    return session?.refresh_token ?? null;
  } catch {
    return null;
  }
}

/**
 * Asks the auth server to exchange a refresh token. 200 means the session is
 * still alive (and rotates the token); 400/401 means it was revoked.
 * Only the status is ever returned.
 */
export async function refreshStatus(context: BrowserContext, refreshToken: string): Promise<number> {
  const { url, anonKey } = supabasePublic();
  const response = await context.request.post(
    `${url}/auth/v1/token?grant_type=refresh_token`,
    {
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      data: { refresh_token: refreshToken },
      failOnStatusCode: false,
    }
  );
  return response.status();
}

/**
 * Non-destructive session probe: `GET /auth/v1/user` with the session's own
 * access token. This is the same check the app's server components perform
 * (`supabase.auth.getUser()`), and it validates the JWT's session id against
 * the sessions table, so a revoked session answers 401 even while the access
 * token has not expired yet.
 */
export async function userEndpointStatus(context: BrowserContext): Promise<number> {
  const { url, anonKey } = supabasePublic();
  const accessToken = await accessTokenOf(context);
  if (!accessToken) return 0; // no session stored at all
  const response = await context.request.get(`${url}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
    failOnStatusCode: false,
  });
  return response.status();
}

async function accessTokenOf(context: BrowserContext): Promise<string | null> {
  const cookies = await context.cookies(LOCAL_BASE);
  const chunks = cookies
    .filter((c) => /auth-token/.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  if (!chunks.length) return null;
  const joined = chunks.map((c) => c.value).join("");
  const raw = joined.startsWith("base64-")
    ? Buffer.from(joined.slice("base64-".length), "base64").toString("utf8")
    : decodeURIComponent(joined);
  try {
    let parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) parsed = parsed[0];
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
    return (parsed as { access_token?: string })?.access_token ?? null;
  } catch {
    return null;
  }
}

/**
 * The signed-out assertion used across the suite:
 *  1. the browser holds no usable session (`/auth/v1/user` is not 200), and
 *  2. the stored refresh token can no longer mint a new session.
 */
export async function expectSessionRevoked(context: BrowserContext): Promise<void> {
  const userStatus = await userEndpointStatus(context);
  if (userStatus === 200) {
    throw new Error("Expected the session to be revoked, but /auth/v1/user still returns 200");
  }

  const token = await refreshTokenOf(context);
  if (token) {
    const status = await refreshStatus(context, token);
    if (status === 200) {
      throw new Error("The revoked device was able to mint a new session from its refresh token");
    }
  }
}

/** The still-signed-in assertion: the auth server accepts this device. */
export async function expectSessionAlive(context: BrowserContext): Promise<void> {
  const userStatus = await userEndpointStatus(context);
  if (userStatus !== 200) {
    throw new Error(`Expected the session to be alive, but /auth/v1/user returned ${userStatus}`);
  }
}

/* ------------------------------------------------------------------------- */
/* Disposable identities                                                     */
/*                                                                           */
/* Password-changing journeys must never touch the standing audit identity:  */
/* a mid-test failure would otherwise leave the environment holding a        */
/* credential nobody knows. These helpers create a throwaway student (with   */
/* the same campus as identity A, so the trigger accepts it), and remove it  */
/* afterwards through the Supabase admin API.                                */
/* ------------------------------------------------------------------------- */

function bootstrapEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  // Secrets live OUTSIDE this repository. Point AUDIT_ENV_FILE at the file that
  // holds SUPABASE_TOKEN (see README) - it is never committed.
  const envFile = process.env.AUDIT_ENV_FILE;
  if (!envFile) return out;
  try {
    const text = fs.readFileSync(envFile, "utf8");
    for (const line of text.split("\n")) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z_0-9]+)\s*=\s*(.*)$/);
      if (!m) continue;
      let value = m[2].trim();
      // Base44 stores some secrets as bash ANSI-C strings: $'…'
      if (value.startsWith("$'")) value = value.slice(1);
      value = value.replace(/^["']/, "").replace(/["']$/, "");
      out[m[1]] = value;
    }
  } catch {
    // caller reports the missing capability
  }
  return out;
}

let cachedServiceKey: string | null = null;

/** Service-role key, fetched through the management API with SUPABASE_TOKEN. */
export async function serviceRoleKey(): Promise<string> {
  if (cachedServiceKey) return cachedServiceKey;
  const token = bootstrapEnv().SUPABASE_TOKEN;
  if (!token) throw new Error("SUPABASE_TOKEN missing: cannot create disposable identities");
  const { url } = supabasePublic();
  const ref = new URL(url).host.split(".")[0];
  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Management API rejected SUPABASE_TOKEN (HTTP ${response.status})`);
  }
  const keys = (await response.json()) as Array<{ name: string; api_key: string }>;
  const key = keys.find((k) => k.name === "service_role")?.api_key;
  if (!key) throw new Error("service_role key not available");
  cachedServiceKey = key;
  return key;
}

export interface DisposableIdentity {
  id: string;
  email: string;
  password: string;
}

/**
 * Creates a confirmed student on the same campus as identity A. The signup
 * trigger builds the profile row from user_metadata, so no extra writes are
 * needed. Never returns or logs a token.
 */
export async function createDisposableIdentity(
  prefix = "cc-f3",
  campusOverride?: string
): Promise<DisposableIdentity> {
  const serviceKey = await serviceRoleKey();
  const { url } = supabasePublic();
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };

  const anchor = credentials();
  const usersResponse = await fetch(`${url}/auth/v1/admin/users?per_page=200`, { headers });
  const users = (await usersResponse.json()) as { users?: Array<{ id: string; email?: string }> };
  const anchorUser = users.users?.find((u) => u.email?.toLowerCase() === anchor.email.toLowerCase());
  if (!anchorUser) throw new Error("anchor identity not found for campus lookup");

  const profileResponse = await fetch(
    `${url}/rest/v1/profiles?id=eq.${anchorUser.id}&select=university`,
    { headers }
  );
  const profile = (await profileResponse.json()) as Array<{ university: string | null }>;
  const university = campusOverride ?? profile[0]?.university;
  if (!university) throw new Error("anchor identity has no campus to copy");

  const email = `${prefix}-${Date.now()}@universeicos.app`;
  const password = `F3-${Date.now()}-Aa1`;

  const createResponse = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: "F3 Disposable", university },
    }),
  });
  if (!createResponse.ok) {
    throw new Error(`Could not create a disposable identity (HTTP ${createResponse.status})`);
  }
  const created = (await createResponse.json()) as { id: string };
  return { id: created.id, email, password };
}

/** Removes the disposable identity (profile row cascades from auth.users). */
export async function deleteDisposableIdentity(identity: DisposableIdentity): Promise<void> {
  const serviceKey = await serviceRoleKey();
  const { url } = supabasePublic();
  await fetch(`${url}/auth/v1/admin/users/${identity.id}`, {
    method: "DELETE",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  }).catch(() => {
    // Cleanup is best-effort; the identity is harmless and clearly prefixed.
  });
}


/* ------------------------------------------------------------------------- */
/* Mail                                                                      */
/* ------------------------------------------------------------------------- */

/**
 * The project sends auth mail through Resend's SMTP relay. There is no inbox
 * for the fixture domain, so the message is read back from the provider's own
 * record of what it accepted. The body is the real generated mail (it carries
 * a real, single-use recovery link); mailbox delivery to a human inbox is NOT
 * proven by this and is never claimed.
 */
export function resendKey(): string {
  const key = bootstrapEnv().RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY missing: cannot read the sent-mail record");
  return key;
}

export interface SentEmail {
  id: string;
  subject: string;
  lastEvent: string | null;
}

export async function waitForEmail(
  to: string,
  subject: RegExp,
  timeoutMs = 90_000
): Promise<SentEmail> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await fetch("https://api.resend.com/emails?limit=40", {
      headers: { Authorization: `Bearer ${resendKey()}` },
    });
    if (response.ok) {
      const body = (await response.json()) as {
        data?: Array<{ id: string; to?: string[]; subject?: string; last_event?: string }>;
      };
      const match = (body.data ?? []).find(
        (m) => (m.to ?? []).includes(to) && subject.test(m.subject ?? "")
      );
      if (match) {
        return { id: match.id, subject: match.subject ?? "", lastEvent: match.last_event ?? null };
      }
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  throw new Error(`No ${subject} email for the fixture within ${timeoutMs}ms`);
}

export async function emailHtml(id: string): Promise<string> {
  const response = await fetch(`https://api.resend.com/emails/${id}`, {
    headers: { Authorization: `Bearer ${resendKey()}` },
  });
  if (!response.ok) throw new Error(`Could not read the sent email (HTTP ${response.status})`);
  const body = (await response.json()) as { html?: string; text?: string };
  return body.html || body.text || "";
}

/** Absolute links found in a message body, with HTML entities decoded. */
export function linksIn(html: string): string[] {
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) =>
    m[1].replace(/&amp;/g, "&")
  );
  const bare = [...html.matchAll(/https?:\/\/[^\s"'<>]+/g)].map((m) =>
    m[0].replace(/&amp;/g, "&")
  );
  return [...new Set([...hrefs, ...bare])];
}

/** Lists any disposable identities still present (used by the run teardown). */
export async function listDisposableIdentities(): Promise<DisposableIdentity[]> {
  const key = await serviceRoleKey();
  const { url } = supabasePublic();
  const response = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!response.ok) throw new Error(`admin list failed (HTTP ${response.status})`);
  const body = (await response.json()) as { users?: Array<{ id: string; email?: string }> };
  return (body.users ?? [])
    .filter((user) => (user.email ?? "").startsWith("cc-f3"))
    .map((user) => ({ id: user.id, email: user.email ?? "", password: "" }));
}
