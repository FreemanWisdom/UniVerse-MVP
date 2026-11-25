# Staging options for R2 — free paths only

Constraint: **no spend**. Nothing below has been created. This document compares the
two free routes and recommends one.

## (a) Free second Supabase project

A hosted project in the same org, on the free plan.

**What must be verified in the dashboard before anyone plans around it** (none of this is
visible from the API with the current token, so it is listed as owner checks, not facts):

1. **Project count against the org limit.** The org currently reports no paid plan. Free
   orgs are limited to a small number of active projects; production already occupies one.
2. **Whether a free project may be created at all** while production is on free — the
   dashboard is the only authority here.
3. **Pause behaviour.** Free projects pause after a period of inactivity and must be
   restored manually. Re-verified as documented behaviour, not measured on this account.
4. **Backups.** Free projects have none. R2 destroys data on purpose, so this matters less
   than it would for a real environment, but it also means "restore" means "rebuild".
5. **Region and version.** Must be `eu-west-1` and Postgres 17 to match production
   (17.6). A new project may default to a different minor version; check at creation.

**Pros:** same platform, same GoTrue version, same storage and edge-function runtime, so
auth behaviour (ban, refresh-token revocation, session deletion) is genuinely
representative. Edge functions can be deployed and exercised.

**Cons:** shared quota with production, no backups, pauses when idle, and a real
`auth.users` table that will accumulate synthetic identities. Email must be neutralised
(see the isolation list) or it will send real mail.

## (b) Local Supabase CLI + Docker stack

`supabase start` runs Postgres, GoTrue, PostgREST, Storage, Realtime and Studio locally.

**Verified 25 Nov 2026 in this environment:** Docker is **not installed**, and
`pg_dump` is **15.19** against a 17.6 server. So the local path needs two things on the
owner's machine before it can start: Docker Desktop (or equivalent) and a Postgres 17
client — or the Supabase CLI's bundled dump, which sidesteps the client version entirely.

**Pros:** free without limit, disposable (`supabase stop --no-backup` and rebuild in
minutes), no quota shared with production, destructive tests are the point rather than a
risk, and no real email or push can escape if the keys are never set.

**Cons:** parity drift. The local stack's Postgres image tracks a specific major/minor,
GoTrue and Storage are the CLI's pinned versions, and edge functions run in the local
runtime rather than the hosted one. Ban/session behaviour should match, but "should" is
not "verified" — the auth-specific checks are the ones most likely to differ.

## Recommendation

**Local Docker stack as the primary R2 environment; free hosted project only if the
dashboard confirms capacity, and then only for the platform-specific checks.**

Reasoning: R2 is a destructive test campaign. It bans identities, revokes sessions,
expires restrictions and rewrites 96 policies. That work wants an environment you can
throw away and rebuild from a dump in minutes, and it wants zero chance of touching
production data or quota. The local stack gives that for free and without a plan
decision. The one thing it cannot prove is hosted GoTrue behaviour (banned_until,
refresh-token invalidation, session deletion); if the owner wants that evidence, a free
hosted project is the only free way to get it, and it must clear the five dashboard
checks above first.

## Rebuild plan

1. **Dump the schema, not the data.**
   `supabase db dump --schema public,admin,private --schema-only` (or
   `pg_dump 17 --schema-only --no-owner --no-privileges`). A 15.x client cannot dump a
   17.6 server; that is blocker B-2.
2. **Recreate what a dump does not carry:** extensions (`pgcrypto`, `uuid-ossp`,
   `pg_net`, `pg_cron`, `supabase_vault`), the `admin` and `private` schemas and their
   grants, `storage.buckets` rows (5) and the 12 storage policies, and the
   `supabase_realtime` publication membership for the 9 tables.
3. **Leave the cron job out.** Production runs `push_retry_sweep()` every 5 minutes;
   staging must have an empty `cron.job`.
4. **Synthetic data only.** No production rows, no student emails, no `admin.members`
   copies. Identities use `@staging.invalid` (RFC 2606: undeliverable by construction).
5. **Never set** `RESEND_API_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`,
   `PUSH_WORKER_KEY`, `GEMINI_API_KEY` or `OPENAI_API_KEY` in staging. Set
   `mailer_autoconfirm = true` so signup needs no mail at all.
6. **Fix the hardcoded VAPID public key before any staging build.** The client currently
   embeds production's key (blocker B-8). Replace it with
   `process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY` and fall back to the current constant so
   production behaviour is unchanged. In staging, leave the variable unset: a device
   that subscribes then holds a subscription no server can use.

## Three-layer parity check

Run all three after the rebuild and before any R2 migration. If layer 3 fails, parity is
broken and no migration result can be trusted.

**Layer 1 — object counts.** Tables per schema, functions, triggers, policies, indexes,
enums, sequences, buckets. Any mismatch is a stop.

**Layer 2 — fingerprints.** MD5 over normalised definitions, keyed by identity arguments
so overloads cannot hide:

```sql
select md5(string_agg(x, E'\n' order by x)) as functions_fp from (
  select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')|'
         ||p.prosecdef||'|'||coalesce(array_to_string(p.proconfig,','),'')||'|'
         ||md5(p.prosrc) as x
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','admin','private')) s;
```

Repeat for `pg_policies` (`policyname|cmd|qual|with_check`), `pg_trigger` and
`pg_indexes`. `admin_update_user` has two overloads; a fingerprint keyed on name alone
would miss one of them.

**Layer 3 — behavioural: the old bug must reproduce.** Before any R2 migration, staging
must show the *pre-fix* behaviour: a banned identity can still read and write. Concretely,
a fixture whose `profiles.account_status = 'banned'` and which has no restriction row
should be able to `SELECT` from `orbit_feed` and `INSERT` a post. If staging already
denies that, the environment is not a copy of production and every later result is void.
