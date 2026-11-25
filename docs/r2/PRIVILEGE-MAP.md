# Privilege map — callable functions that do not gate on `admin.is_admin()`

Read-only catalog inspection, 25 Nov 2026. This is the list R2 must cover **in addition
to** the `is_admin()` change: adding `account_active()` to `is_admin()` alone leaves every
row below untouched.

## Counts

- Callable functions in `public`, `admin`, `private` (anon or authenticated): **82**
- Gating on `admin.is_admin()` and nothing else: **21**
- Referencing an authorisation primitive **beyond** `is_admin`: **24**
- Of those, gating on something **other than `is_admin`** (no `is_admin` call at all):
  **21** ← the number that matters
- The remaining 3 (`admin_get_user`, `admin_list_admins`, `admin_update_user`) call
  `is_admin` *and* a scope primitive, so the `is_admin` change covers them.

## The 21 functions

| Function | Gate | What it does |
|---|---|---|
| `admin.claim_initial_super_admin` | `admin.members` empty + token hash | First-run bootstrap; dead once any member row exists |
| `public.admin_accept_super_admin_invitation` | `_is_active_super_admin` is *not* the gate — invitation token + email match | Consumes an invitation, inserts an `admin.members` row |
| `public.admin_bootstrap` | reads `admin.members` for the caller | Returns `{authorized, role}`; the app's admin gate |
| `public.admin_create_super_admin_invitation` | `_is_active_super_admin` | Creates an invitation (email + hashed token) |
| `public.admin_emergency_lockdown` | `is_super_admin` | Toggles the global lockdown flag |
| `public.admin_grant_role` | `is_super_admin` | Grants or changes a member's role |
| `public.admin_list_super_admin_invitations` | `_is_active_super_admin` | Lists invitations |
| `public.admin_prepare_student_import` | `is_student_registry_admin` | Creates a student import job |
| `public.admin_revoke_super_admin_invitation` | `_is_active_super_admin` | Revokes an invitation |
| `public.admin_set_campus_admin` | `is_super_admin` | Assigns a school admin |
| `public.admin_set_feature_flag` | `is_super_admin` | Toggles a feature flag |
| `public.admin_upsert_school` | `is_super_admin` | Creates or updates a school |
| `public.ambassador_escalate_report` | `ambassador_get_scope` | Escalates a report within the caller's campus |
| `public.ambassador_get_campus_stats` | `ambassador_get_scope` | Campus statistics |
| `public.ambassador_get_scope` | `admin.members` + role `campus_ambassador` | Returns the caller's ambassador scope |
| `public.ambassador_list_reports` | `ambassador_get_scope` | Lists campus reports |
| `public.get_whisper_moderation_queue` | `is_whisper_moderator` (**JWT claim**) | Whisper moderation queue |
| `public.import_student_rows` | `is_student_registry_admin` | Bulk student import |
| `public.is_student_registry_admin` | `private.student_registry_admins` | Predicate |
| `public.is_whisper_moderator` | `auth.jwt() -> app_metadata ->> 'role'` | Predicate, **never reads the database** |
| `public.review_whisper_report` | `is_whisper_moderator` (**JWT claim**) | Moderates a whisper report |

The three that combine `is_admin` with a scope check:
`public.admin_get_user` (`is_admin` + `admin.members`),
`public.admin_list_admins` (`is_admin` + `admin.members`; **anon-executable**, gated
internally), `public.admin_update_user` (`is_admin` + `role_name` + `can_manage`).

## The primitives, and what they read

| Primitive | Source of truth |
|---|---|
| `admin.is_admin(uid)` | `admin.members` ⋈ `admin.roles`, role in (super_admin, platform_admin, school_admin, moderator), `is_active` |
| `admin.is_super_admin(uid)` | same, role = `super_admin` |
| `admin._is_active_super_admin(uid)` | same, explicit argument |
| `admin.role_name(uid)`, `admin.can_manage(school)` | role name; `admin.school_admin_assignments` for school scope |
| `public.is_whisper_moderator()` | **JWT `app_metadata.role`** — no database read |
| `public.is_student_registry_admin()` | `private.student_registry_admins` |
| `public.ambassador_get_scope()` | `admin.members` ⋈ `admin.roles`, role = `campus_ambassador` |

Two consequences for R2:

1. **Gating must happen at the RPC entry point, not inside one primitive.** Patching
   `is_admin()` covers 21 functions; the other 21 need their own `account_active()` call
   (or a patch to each primitive they use, which is more places to get wrong).
2. **`is_whisper_moderator()` cannot be fixed in SQL.** A banned user whose token carries
   `app_metadata.role = 'admin'` keeps whisper moderation until the token expires or
   `app_metadata` is cleared. R2 must add `account_active()` to the two whisper RPCs and
   the owner must clear the claim on any compromised account.

## The query (re-runnable)

```sql
with callable as (
  select n.nspname as schema, p.proname as fn, p.prosrc as src,
         has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','admin','private') and p.prokind = 'f'
    and (has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
)
select schema, fn, anon_can,
       (src ~ 'admin\.is_admin\s*\(')              as uses_is_admin,
       (src ~ 'admin\.is_super_admin\s*\(')        as uses_is_super_admin,
       (src ~ '_is_active_super_admin\s*\(')       as uses_active_super_admin,
       (src ~ 'admin\.role_name\s*\(')             as uses_role_name,
       (src ~ 'admin\.can_manage\s*\(')            as uses_can_manage,
       (src ~ 'app_metadata')                      as uses_jwt_claim,
       (src ~ 'student_registry_admins')           as uses_registry_table,
       (src ~ 'is_student_registry_admin\s*\(')    as uses_registry_predicate,
       (src ~ 'is_whisper_moderator\s*\(')         as uses_whisper_predicate,
       (src ~ 'campus_ambassador')                 as uses_ambassador_role,
       (src ~ 'ambassador_get_scope\s*\(')         as uses_ambassador_scope,
       (src ~ 'admin\.members')                    as reads_admin_members
from callable
where src ~ 'admin\.is_admin\s*\(|admin\.is_super_admin\s*\(|_is_active_super_admin\s*\(|admin\.role_name\s*\(|admin\.can_manage\s*\(|app_metadata|student_registry_admins|is_student_registry_admin\s*\(|is_whisper_moderator\s*\(|campus_ambassador|ambassador_get_scope\s*\(|admin\.members'
order by schema, fn;
```

Count with `... where not uses_is_admin;` to reproduce the 21.
