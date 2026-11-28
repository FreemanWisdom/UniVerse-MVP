# Official "UniVerse" account and delegated publish-as-UniVerse

Design and implementation record. **Nothing in `sql/official-account-*` has been
applied**, and no publish function has ever been called against production.

## Why a separate flag

`is_verified` means "email confirmed" (36 of 47 historic users) and
`student_verified` means "campus verified". Overloading either would mark dozens of
students official. The badge is therefore driven by a new
`profiles.is_official` boolean, rendered by `src/components/official-badge.tsx`,
which is visually distinct from the student badges.

## Accountability

`admin.announcements.published_by` stays the real admin's `auth.uid()`.
`author_profile_id` carries the official identity, and the audit row records
`as_official: true` plus the official profile id. Publishing never borrows the
official account's session: the account cannot sign in at all.

## Resolution without hardcoded ids

The official account is resolved from the flag (`where p.is_official`), and a
unique partial index (`profiles_one_official`) guarantees at most one row can hold
it. No UUID appears in application code.

## Delegation

`admin.official_publishers` (RLS on, no policies, no client grants) holds
`user_id, granted_by, granted_at, revoked_at`. Active means `revoked_at is null`.

- `admin_set_official_publisher(uuid, boolean)` — super admin only, upserts so a
  re-grant after a revoke clears `revoked_at`, audited both ways.
- `admin_list_official_publishers()` — super admins see the roster; other admins
  see only their own row, which is how the publish UI knows whether to offer the
  toggle.
- `admin_publish_official_announcement(text, text, text)` — re-checks the grant on
  every call (no caching), so a revoke applies to the next publish. **Super admins
  are not implicitly allowed**; the first grant is seeded explicitly.

## Files

| File | Purpose |
|---|---|
| `sql/official-account-schema.sql` | flag, unique index, `author_profile_id`, grants table |
| `sql/official-account-guard.sql` | guard trigger change + `grant select (is_official)` |
| `sql/official-account-functions.sql` | the four functions, with the v2 diff |
| `sql/official-account-exclusions.sql` | minimal predicates on discover, search, reputation |
| `sql/official-account-seed.sql` | first grant, parameterised by `<OWNER_USER_ID>` |
| `sql/official-signup-allow.sql` / `-revert.sql` | time-boxed signup exception and its byte-identical restore |
| `*.rollback.sql` | one per file above |

## Apply order

1. `official-account-schema.sql`
2. `official-account-guard.sql`
3. `official-account-functions.sql`
4. `official-account-exclusions.sql`
5. account creation window (below)
6. `official-account-seed.sql`

The frontend must ship **after** step 2, because it selects `is_official`.

## Account creation (owner-supervised, short window)

1. Apply `official-signup-allow.sql`.
2. Create the user through the Auth admin API:
   `POST /auth/v1/admin/users` with `email: official@universeicos.app`,
   `email_confirm: true`, `ban_duration: "876000h"`, `user_metadata:
   {"official_account": "true"}`, and a random 64-character password generated
   in the same process and never written down.
3. Service-role SQL: `update public.profiles set is_official = true, full_name =
   'UniVerse', avatar_url = '/icon.svg' where id = '<the new id>';`
4. Apply `official-signup-revert.sql`, then verify the md5 equals the value in
   its header.
5. Verify sign-in is refused for that account.

The exception is never left in place; `official-signup-revert.sql` restores the
function byte for byte.

## First live test (do not run without approval)

1. Pick a campus whose member count is exactly 1 and whose only member is the
   owner: `select university, count(*) from public.profiles group by 1 having
   count(*) = 1;`
2. Publish `campus:<that school>` with a one-line body.
3. Confirm exactly one `public.notifications` row was created.
4. Deactivate: `update admin.announcements set is_active = false where id = '...';`

## Unverified

- The SQL has not been parsed by Postgres. It was written against live definitions
  and diffed, but never executed anywhere.
- No publish path has run, so the fan-out and audit rows are unproven at runtime.
- The badge rendering is untested in a browser until the SQL is applied and a
  build runs against it.
