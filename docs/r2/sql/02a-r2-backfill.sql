-- =====================================================================
-- R2 migration 2 — backfill from profiles.account_status
-- DRAFT: NOT APPLIED
--
-- Run AFTER 01a. Writes restriction rows for the two non-active profiles and
-- touches nothing else.
--
-- Verified before drafting (25 Nov 2026, read-only):
--   profiles: 59 total, 1 'banned', 0 'suspended', 1 'restricted', 57 'active'.
--   admin.user_restrictions: 1 row, all flags true, no expiry, subject 'active'.
--   => the SELECTs below never match that row, so it is untouched by design.
--
-- actor_id is NOT NULL in admin.audit_log and admin.write_audit() raises
-- 'not_authenticated' when auth.uid() is null, so a migration run from the SQL
-- editor MUST supply an actor explicitly. Set it once, in this session:
--
--   select set_config('r2.actor', '<your-admin-uuid>', false);
--
-- =====================================================================

begin;

do $$
declare
  v_actor uuid := nullif(current_setting('r2.actor', true), '')::uuid;
  v_n     integer;
begin
  if v_actor is null then
    raise exception 'r2.actor is not set. Run: select set_config(''r2.actor'', ''<your-admin-uuid>'', false);';
  end if;

  -- 1) Banned profiles get a hard block, no expiry, all capabilities false.
  with target as (
    select p.id
    from public.profiles p
    where p.account_status = 'banned'
  ), upserted as (
    insert into admin.user_restrictions
      (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
       blocked, reason, expires_at, updated_by, updated_at)
    select t.id, false, false, false, false, false,
           true, 'Backfilled from profiles.account_status = banned', null, v_actor, now()
    from target t
    on conflict (user_id) do update
      set blocked = true,
          can_post = false,
          can_message = false,
          can_upload = false,
          can_use_whisper = false,
          can_marketplace = false,
          expires_at = null,
          updated_by = v_actor,
          updated_at = now()
      where admin.user_restrictions.blocked is not true
    returning user_id
  )
  select count(*) into v_n from upserted;

  insert into admin.audit_log (actor_id, action, target_type, target_id, result, metadata)
  values (v_actor, 'r2_backfill_banned', 'migration', 'r2/02a', 'success',
          jsonb_build_object('rows_written', v_n, 'source', 'profiles.account_status'));

  -- 2) Suspended profiles: reads allowed, writes blocked, no hard block.
  with target as (
    select p.id
    from public.profiles p
    where p.account_status = 'suspended'
  ), upserted as (
    insert into admin.user_restrictions
      (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
       blocked, reason, expires_at, updated_by, updated_at)
    select t.id, false, false, false, false, false,
           false, 'Backfilled from profiles.account_status = suspended', null, v_actor, now()
    from target t
    on conflict (user_id) do update
      set blocked = false,
          can_post = false,
          can_message = false,
          can_upload = false,
          can_use_whisper = false,
          can_marketplace = false,
          updated_by = v_actor,
          updated_at = now()
      where admin.user_restrictions.blocked
         or admin.user_restrictions.can_post
    returning user_id
  )
  select count(*) into v_n from upserted;

  insert into admin.audit_log (actor_id, action, target_type, target_id, result, metadata)
  values (v_actor, 'r2_backfill_suspended', 'migration', 'r2/02a', 'success',
          jsonb_build_object('rows_written', v_n));
end $$;

-- 3) Verify inside the transaction before committing.
do $$
declare
  v_expected integer;
  v_actual   integer;
begin
  select count(*) into v_expected from public.profiles where account_status = 'banned';
  select count(*) into v_actual
    from public.profiles p
    join admin.user_restrictions r on r.user_id = p.id
   where p.account_status = 'banned' and r.blocked;
  if v_actual <> v_expected then
    raise exception 'backfill mismatch: % banned profiles, % blocked rows', v_expected, v_actual;
  end if;
end $$;

commit;
