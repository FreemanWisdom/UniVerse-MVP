# R2 migration plan — twelve small steps

**Nothing here is applied.** Migrations 1–3 are drafted under `docs/r2/sql/` with
rollbacks. Migrations 4–12 are described only, deliberately: they depend on what the
first three reveal.

## The constraint that shapes step 2

`admin.user_restrictions` currently holds **one row**: all five capability flags `true`,
no expiry, no reason, and its subject's `profiles.account_status` is `active`. It is a
no-op today — `admin.user_allowed()` returns `true` for every capability — and it is in
real use, so the backfill must not touch it. Meanwhile the one profile with
`account_status = 'banned'` has **no** restriction row. The migration must add a row for
the banned profile and leave the existing row exactly as it is.

## Order and rationale

Inert first, then data, then behaviour, then surface. Each step is separately reversible
and separately testable, so a failure at step 5 never needs a rollback of steps 1–4.

| # | Purpose | Draft file | Rollback | Test | Risk |
|---|---|---|---|---|---|
| 1 | **Inert prep.** Add `admin.user_restrictions.blocked` (default `false`); create `public.account_active(uuid)` (service-role only) and `public.account_active()` (client, uses `auth.uid()`), both `STABLE SECURITY DEFINER`, pinned `search_path`, fail closed. Nothing is enforced yet. | `sql/01a-r2-prep-inert.sql` | `sql/01a-r2-prep-inert.rollback.sql` | Function returns `true` for every active fixture; `false` for `null` uid; `false` when the profile row is missing; `authenticated` cannot call the uuid variant; `anon` cannot call either. | Low. Additive. A `blocked` column with a default on a 1-row table is instant. |
| 2 | **Backfill.** For each profile with `account_status = 'banned'`, insert a restriction row with `blocked = true` and all capabilities false. For `suspended`, `blocked = false` + capabilities false. Touch nothing else — in particular not the existing all-true row. | `sql/02a-r2-backfill.sql` | `sql/02a-r2-backfill.rollback.sql` | Row counts before/after; the existing row's `updated_at` unchanged; banned fixture now `account_active() = false`; active fixture still `true`. | Medium. First data write. Must be idempotent and scoped by status. |
| 3 | **Atomic ban/unban write-through.** Rewrite the 3-arg `admin_update_user` so `ban`/`suspend`/`unban`/`unsuspend` write `admin.user_restrictions` **and** `profiles.account_status` in one transaction with one audit row; rewrite `admin_set_user_restrictions` to set `blocked = false` explicitly and refuse to run on a banned subject. | `sql/03a-r2-ban-write-through.sql` | `sql/03a-r2-ban-write-through.rollback.sql` | Ban → both rows consistent, one audit row; unban → both cleared; partial restriction on an active user → `blocked` stays false; partial restriction on a banned user → refused. | **High.** This is the first behaviour change. A bug here can lock a real user out. |
| 4 | **Consolidate `admin_update_user`.** Drop the 2-arg overload after confirming no caller uses it (repo call site passes three args; no HTML caller exists). Until this lands, the 2-arg path still writes only `profiles.account_status`, so **3 and 4 belong to the same maintenance window.** | `sql/04a-drop-admin-update-user-2arg.sql` | `sql/04a-…rollback.sql` (recreates the 2-arg body verbatim) | Both overloads gone → single function; app still bans/suspends; PostgREST no longer returns 300 on ambiguity. | Medium. Irreversible without the captured body; snapshot it first. |
| 5 | **Policies, in batches.** Write policies before read policies, low-risk tables first. `profiles` and `orbit_feed` **last**. `profiles_own_insert` stays ungated (the row does not exist yet when it runs). `tribe_join_requests` tested specifically because it is the only FORCE RLS table. | `sql/05a…` … `05f…` | one per batch | Per batch: banned fixture blocked, active fixture unaffected, `INSERT` still works for active users. | **Highest.** 96 policies. One malformed predicate and a table is unreachable for everyone. |
| 6 | **RPCs.** Entry gate on the 21 functions in `PRIVILEGE-MAP.md` plus the writing RPCs; `raise … using errcode = '42501'` so PostgREST maps it to 403. | `sql/06a…` | per function | Banned fixture → 403 `account_restricted`; active → unchanged. | High. Signature-preserving `CREATE OR REPLACE` only; no new overloads. |
| 7 | **Admin gating.** Add `account_active()` to `is_admin()`, `is_super_admin()`, `_is_active_super_admin()`. **Only after break-glass is proven** on staging. | `sql/07a-admin-gating.sql` | `07a…rollback.sql` | Banned admin loses all admin RPCs; active admin unaffected; break-glass restores a banned admin. | **Critical.** A mistake locks every admin out. |
| 8 | **Storage.** Classify the 4 public buckets first (read-only: bucket flags + object counts, no downloads). Gate `INSERT`/`UPDATE`/`DELETE` on `storage.objects`; accept that public bucket reads cannot be gated at the CDN. | `sql/08a-storage-gating.sql` | `08a…rollback.sql` | Banned fixture upload → 403; active → 201; public URL still 200 (documented limitation). | Medium. Uploads break for everyone if the predicate is wrong. |
| 9 | **Session/auth enforcement.** Ban via Auth admin API (`ban_duration`) and revoke sessions. Database already denies; this closes sign-in and refresh. | code, not SQL | unban via API | Sign-in before/after ban; refresh before/after; existing JWT still authenticates but reads nothing. | Medium. Wrong `ban_duration` strands a user. |
| 10 | **Frontend restricted screen.** `/restricted` page, layout guard, middleware or per-page guard (layouts render in parallel with pages, so a layout early-return does not stop a page's data fetch). | code | revert commit | Banned user sees the screen, not a broken page. | Low. |
| 11 | **Push on ban.** Delete the banned user's `push_subscriptions` rows; `send-push` skips restricted recipients; allow re-subscribe after reinstatement. | `sql/11a…` + code | restore rows? (not recoverable — document) | No push delivered after ban; re-subscribe works after unban. | Medium. Deleting rows is not reversible; that is intended. |
| 12 | **Fix the misleading 204.** `admin_update_user` currently returns success for a no-op; make a no-op distinguishable. | code/SQL | revert | Banning an already-banned user reports the truth. | Low. |

## Performance approach

- **Wrap the predicate:** policies call `(select public.account_active())`. Tested with
  `EXPLAIN` on 18 Nov 2026: PostgreSQL already hoists a non-correlated `STABLE` call into
  a One-Time Filter, so the wrapper is belt-and-braces rather than a necessity. Keep it —
  it guarantees the shape if a policy later grows a correlated clause.
- **The real per-row cost is `auth.uid()`.** The performance advisor reports **50**
  `auth_rls_initplan` warnings today, because policies call `auth.uid()` directly instead
  of `(select auth.uid())`. R2 adds one predicate per policy; it should not also add a
  second per-row `auth.uid()` call. Inside `account_active()`, `auth.uid()` is evaluated
  once per statement, not per row, because the function is not correlated.
- **Do not index `blocked`.** `admin.user_restrictions` has a primary key on `user_id`
  and one row per user; the predicate's lookup is already an index probe. A partial index
  would be dead weight.
- **`profiles` existence check:** `account_active()` verifies the profile row exists
  (fail closed on an orphan token). That is one extra primary-key probe per statement,
  not per row.

## Things that must not be lost in the shuffle

- `profiles_own_insert` stays **ungated**: `account_active()` requires a profile row, and
  during that INSERT it does not exist yet. Gating it breaks signup.
- `public.tribe_join_requests` has **FORCE ROW LEVEL SECURITY**. A `SECURITY DEFINER`
  function is still subject to its policies there, so every test must include that table
  rather than assuming definer bypass.
- The four public storage buckets are CDN-served. No policy change can retract an object
  that is already public.
