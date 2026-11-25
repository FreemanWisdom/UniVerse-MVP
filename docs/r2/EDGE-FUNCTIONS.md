# Edge functions and R2

Inventory read from the management API on 25 Nov 2026. "Repo source" means a directory
exists under `supabase/functions/`.

| Function | Version | `verify_jwt` | Repo source | Needed for R2 staging |
|---|---|---|---|---|
| `study-ai-tutor` | 18 | true | **yes** | Optional. Already hardened (v18, 21 Nov). Useful as the R2 example of a function that must also check `account_active()`. |
| `send-push` | 21 | **false** (by design) | **yes** | **Yes.** It is the only function that reaches a banned user after a ban. |
| `verify-student` | 11 | true | no | No |
| `verify-student-public` | 13 | false | no | No |
| `study-resource-access` | 12 | true | no | No |
| `import-students` | 9 | true | no | No |
| `admin-key-login` | 10 | false | no | No — retired stub, returns 410 |
| `admin-key-login-v2` | 12 | false | no | No — retired stub, returns 410 |

Six of eight have no source in the repo (blocker B-4). A staging environment built from
the repo gets two functions; that is sufficient for R2.

## `send-push` — how it authenticates, and what it does not check

Source: `supabase/functions/send-push/index.ts` (v21).

**Caller authentication.** `verify_jwt = false`, deliberately: the function is not
called by browsers, it is called by a database trigger. It authenticates the *caller*
with a shared secret:

```ts
if (!workerKey || req.headers.get("apikey") !== workerKey) { /* 401 */ }
```

`workerKey` comes from `Deno.env.get("PUSH_WORKER_KEY")`, and the trigger
`universeicos_notify_push_on_notification` reads the same value from
`vault.decrypted_secrets` (`universe_push_worker_v2`) before calling
`net.http_post`. So the model is: shared secret between the database and the function,
not a user identity.

**Restriction enforcement: none.** Verified 25 Nov 2026 — the function selects
subscriptions by `user_id` with the service role and sends, with no reference to
`profiles.account_status`, `admin.user_restrictions` or `admin.user_allowed`. The
trigger does not filter either: it forwards the notification record as-is. So a banned
user keeps receiving pushes to every device still subscribed.

**Service role is the real risk surface.** The function reads and writes with
`SUPABASE_SERVICE_ROLE_KEY`, which bypasses RLS entirely. Any R2 rule enforced in
policies is invisible to it.

## Exact changes R2 would need in `send-push`

1. **Skip blocked recipients.** Before fetching subscriptions, resolve the recipient's
   status and return early:
   `{ ok: true, skipped: "account_restricted" }` when the user is banned (or suspended
   and the notification type is a write-adjacent one). Use the service role and read
   `admin.user_restrictions` directly, or call `public.account_active(user_id)` — the
   uuid-taking variant is service-role-only by design, which is exactly this case.
2. **Delete stale subscriptions on ban.** When a ban lands (migration 3 or 11), delete
   that user's `push_subscriptions` rows rather than leaving dead endpoints to be
   retried by `push_retry_sweep()`. Re-subscribe is then an explicit user action after
   reinstatement, which is the product decision already taken.
3. **Keep the worker-key check exactly as it is.** Do not switch this function to
   `verify_jwt = true`: the caller is a trigger, not a user.
4. **No change to the VAPID handling.** `VAPID_PUBLIC_KEY` is client-side by design
   (it must match the subscription's `applicationServerKey`); `VAPID_PRIVATE_KEY` stays
   server-only.

## `study-ai-tutor` — the pattern the other functions should copy

v18 verifies the caller with `supabase.auth.getUser(token)` and derives the user id from
the verified result; missing, malformed, expired and badly signed tokens all return 401.
Verified live on 21 Nov 2026: anon-key-as-Bearer now returns
`{"error":"Authentication required."}`.

What R2 still needs there is the second half: after `getUser`, check
`account_active(user.id)` and return 403 `account_restricted` for a banned user. Without
it, a banned user with a live JWT can still spend Gemini quota. That is a deliberate
deferral, not an oversight: it belongs with the RPC enforcement phase so the behaviour
matches the rest of the surface.
