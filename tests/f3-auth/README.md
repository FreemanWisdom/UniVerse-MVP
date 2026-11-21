# F3 session-scope suite

Playwright coverage for the auth session-termination work in commit `9f2a8d9`
(`fix(auth): enforce explicit session logout scopes`).

| Journey | Assertion |
|---|---|
| F3-A | Normal sign-out uses `scope: "local"` — the other device stays signed in |
| F3-B | Password change revokes other sessions (`scope: "others"`) and keeps this one |
| F3-C | Password recovery revokes others and leaves the user signed in |
| F3-D | "Sign out of all devices" uses `scope: "global"` and requires confirmation |
| F3-E | The launch gate reuses the local-scope control |
| F3-F | A failed sign-out keeps the session and reports the failure |
| F3-G | Signed-out auth pages still render; Settings keeps both session actions |

## Safety

- **Local build only.** `baseURL` defaults to `http://localhost:3000`. Port 3000
  is deliberate: it is the only localhost origin in the project's Supabase
  redirect allow-list, and the email-recovery test needs it.
- The suite creates its own disposable identities (`cc-f3-*@…`) through the
  admin API and deletes them in a `finally` block. `f3-teardown.ts` sweeps any
  identity a killed run left behind.
- It never bans, modifies or messages a real account. Do not point it at
  production without a separate decision: F3-D ends every session on the
  account it uses.

## Running

```bash
npm install                 # once
npx playwright install chromium

# terminal 1 — the app under test
cd ../.. && npm run build && npx next start -p 3000

# terminal 2
AUDIT_STUDENT_A_EMAIL=... AUDIT_STUDENT_A_PASSWORD=... \
AUDIT_ENV_FILE=/path/to/private/env \
npx playwright test --project=f3-local --project=f3-global-local
```

Run the destructive global-logout project last, or separately with
`npm run test:global`.

## Environment variables (names only)

| Variable | Purpose |
|---|---|
| `AUDIT_LOCAL_URL` | Base URL of the local build (default `http://localhost:3000`) |
| `AUDIT_STUDENT_A_EMAIL` / `AUDIT_STUDENT_A_PASSWORD` | The standing test identity the journeys sign in as |
| `AUDIT_ENV_FILE` | Path to a file **outside this repo** holding `SUPABASE_TOKEN` (used to mint the service-role key for disposable identities) and the `AUDIT_*` values |
| `F3_APP_ENV_FILE` | Optional path to the app's `.env.local`; defaults to the repo root `.env.local` |

No credential, token or key belongs in this folder. `.auth/`, `test-results/`
and `playwright-report/` are ignored.
