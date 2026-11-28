-- =====================================================================
-- Official account - seed the first grant
-- DRAFT: NOT APPLIED
--
-- Replace <OWNER_USER_ID> with the owner's auth.users id before running.
-- Super admins are NOT implicitly allowed, so the first grant must be explicit.
-- =====================================================================

begin;

insert into admin.official_publishers (user_id, granted_by, granted_at)
values ('<OWNER_USER_ID>'::uuid, '<OWNER_USER_ID>'::uuid, now())
on conflict (user_id) do update
  set granted_by = excluded.granted_by, granted_at = now(), revoked_at = null;

commit;
