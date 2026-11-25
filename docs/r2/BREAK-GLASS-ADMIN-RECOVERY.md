# Break-glass: restoring admin access when every admin is locked out

**Status: design only. Nothing here has been executed.** The SQL below is a procedure
to run by hand with the service role, in the SQL editor, when the normal path is gone.

## Why the documented path does not work

`admin.claim_initial_super_admin(p_token)` is **first-run bootstrap, not recovery**. Its
second statement is:

```sql
if exists (select 1 from admin.members limit 1) then
  return jsonb_build_object('authorized', false, 'reason', 'bootstrap_already_completed');
end if;
```

Verified 25 Nov 2026: `admin.members` holds **5 rows, 4 active, all `super_admin`**. So
the function returns `bootstrap_already_completed` for everyone, forever, and cannot
restore anything. It is also gated on a token in `admin.bootstrap_tokens` whose rows
may already be consumed.

`public.admin_accept_super_admin_invitation(token)` is the second candidate, and it
fails for the same class of reason: it needs an unexpired, unrevoked invitation row and
a caller whose `auth.users.email` matches the invitee. If the lockout is caused by a
mistake in `admin.members`, no invitation can fix it.

## The five privilege primitives (verified 25 Nov 2026)

| Primitive | Definition | What it reads |
|---|---|---|
| `admin.is_admin(uid default auth.uid())` | role in `super_admin, platform_admin, school_admin, moderator`, `m.is_active` | `admin.members` ⋈ `admin.roles` |
| `admin.is_super_admin(uid default auth.uid())` | role = `super_admin`, `m.is_active` | `admin.members` ⋈ `admin.roles` |
| `admin._is_active_super_admin(uid)` | same as above, explicit argument | `admin.members` ⋈ `admin.roles` |
| `admin.role_name(uid)` / `admin.can_manage(school)` | scope checks layered on the role | `admin.members` ⋈ `admin.roles`, `admin.school_admin_assignments` |
| `public.is_whisper_moderator()` | **JWT claim** `app_metadata.role in ('admin','moderator')` | the token, not the database |
| `public.is_student_registry_admin()` | membership row | `private.student_registry_admins` |
| `public.ambassador_get_scope()` | role = `campus_ambassador` + `m.is_active` | `admin.members` ⋈ `admin.roles` |

Every database-backed primitive collapses to **one lever**: a row in `admin.members`
with `is_active = true` and a `role_id` pointing at the right `admin.roles.name`.
Only `is_whisper_moderator` is different, and it is the one that R2's ban check cannot
touch, because it never consults the database at all.

## The procedure

Run as `service_role` (SQL editor, or `psql` with the service connection string).
Service role bypasses RLS on `admin.*` and is not subject to `public.account_active()`,
which is the whole point: **the recovery must not require the ban check to pass.**

### 1. Diagnose (read-only, run first)

```sql
-- Who is an admin, and are they active?
select m.user_id, r.name as role, m.is_active, m.school_id
from admin.members m join admin.roles r on r.id = m.role_id
order by r.name, m.is_active desc;

-- Is anyone blocked?
select user_id, blocked, expires_at, updated_by, updated_at
from admin.user_restrictions where blocked;

-- Is the platform in lockdown? (lockdown blocks writes for everyone)
select lockdown, reason, enabled_by, enabled_at from admin.emergency_state where id;

-- Did the profile row survive? (account_active() denies when it is missing)
select count(*) from public.profiles where id = '<admin-uuid>';
```

### 2. Restore the membership row

```sql
-- Pick the role id once.
select id, name from admin.roles where name = 'super_admin';

insert into admin.members (user_id, role_id, school_id, is_active, created_at, updated_at)
values ('<admin-uuid>', '<super-admin-role-id>', null, true, now(), now())
on conflict (user_id) do update
  set role_id = excluded.role_id,
      is_active = true,
      updated_at = now();
```

`admin.members` has a primary key on `user_id` (one role per admin), so the upsert is
the whole operation. If the row exists but `is_active = false`, the update re-activates
it.

### 3. Clear the block on that admin

Only needed once R2 migration 1 has landed, because until then `blocked` does not exist
and nothing consults it.

```sql
update admin.user_restrictions
   set blocked = false,
       expires_at = null,
       updated_by = null,          -- no human actor; the audit row records why
       updated_at = now()
 where user_id = '<admin-uuid>';
```

If no row exists, nothing is blocked and this is a no-op. Do **not** insert a row of
all-true capabilities "to be safe": an all-true row is inert today but becomes a
statement of intent the moment capability enforcement ships.

### 4. Restore the profile row if it is missing

`account_active()` fails closed on a missing profile, so a deleted profile is an
invisible lockout.

```sql
insert into public.profiles (id, full_name, university)
select u.id, coalesce(u.raw_user_meta_data->>'full_name', 'Recovered admin'),
       u.raw_user_meta_data->>'university'
from auth.users u
where u.id = '<admin-uuid>'
on conflict (id) do nothing;
```

### 5. Release lockdown if it is stuck on

```sql
update admin.emergency_state
   set lockdown = false, reason = 'break-glass release', updated_at = now()
 where id = true;
```

### 6. Verify before telling anyone it worked

```sql
-- All three primitives must agree.
select admin.is_admin('<admin-uuid>')            as is_admin,
       admin.is_super_admin('<admin-uuid>')      as is_super_admin,
       admin._is_active_super_admin('<admin-uuid>') as active_super_admin;
-- expected: true, true, true

-- And the R2 predicate, once it exists:
select public.account_active('<admin-uuid>');     -- expected: true
```

Then sign in as that admin and call `public.admin_bootstrap()`; it should return
`{"authorized": true, "role": "super_admin"}`.

### 7. Audit it

```sql
insert into admin.audit_log (actor_id, action, target_type, target_id, result, metadata)
values ('<recovered-admin-uuid>', 'break_glass_admin_recovery', 'user', '<admin-uuid>',
        'success',
        jsonb_build_object(
          'reason', '<one line: what was locked out and why>',
          'channel', 'service_role_sql_editor',
          'primitives_restored', jsonb_build_array('admin.members'),
          'blocked_cleared', true));
```

**Two constraints, verified 25 Nov 2026, that the earlier drafts got wrong:**

- `admin.audit_log.actor_id` is `NOT NULL`. There is no "system" actor; a row needs a
  real uuid. Use the recovered admin's own id (as above) and record the channel in
  `metadata`.
- `admin.write_audit()` raises `not_authenticated` when `auth.uid()` is null, so it
  **cannot be called from the SQL editor** or from any migration. Direct inserts into
  `admin.audit_log` are the only option there, and that is also why the R2 migration
  drafts require `select set_config('r2.actor', '<uuid>', false)` first.

`admin.audit_log` has `prevent_audit_mutation` on it, so the row is append-only once
written.

### 8. Revoke the temporary access

Break-glass exists to restore the smallest thing that was lost. If you inserted a
`super_admin` row only to get back in, downgrade it after the real admin is restored:

```sql
update admin.members
   set role_id = (select id from admin.roles where name = 'moderator'),
       updated_at = now()
 where user_id = '<temporary-uuid>';
```

or deactivate it entirely:

```sql
update admin.members set is_active = false, updated_at = now()
 where user_id = '<temporary-uuid>';
```

## The two paths the database cannot fix

- **`is_whisper_moderator()` reads `auth.jwt() -> 'app_metadata' ->> 'role'`.** A user
  holding that claim keeps moderation powers on `get_whisper_moderation_queue` and
  `review_whisper_report` for as long as the token lives, whatever the database says.
  If a compromised account carries it, the only remedy is to change `app_metadata`
  (service role, Auth admin API) and revoke sessions. R2 should add
  `account_active()` to those two RPCs, but the claim itself must be cleared.
- **`private.student_registry_admins`** is a separate roster. Restoring admin access
  does not restore import rights; that is a row in that table.

## What this procedure deliberately does not do

- It does not use `claim_initial_super_admin` (cannot work; see above).
- It does not touch `auth.users`, passwords or sessions. If the lockout is an auth
  problem rather than an authorisation problem, use the dashboard's password reset or
  the Auth admin API, and treat that as a separate incident.
- It does not require `account_active()` to return true at the start. Service role is
  not subject to RLS, and the predicate is a function the recovery never calls.
