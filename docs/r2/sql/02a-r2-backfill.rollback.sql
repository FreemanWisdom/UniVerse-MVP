-- =====================================================================
-- Rollback for R2 migration 2 — backfill
-- DRAFT: NOT APPLIED
--
-- Removes only the rows this migration could have created or changed: rows
-- whose reason is the backfill marker. The pre-existing restriction row has a
-- different (or null) reason and is therefore never matched.
-- =====================================================================

begin;

do $$
declare
  v_actor uuid := nullif(current_setting('r2.actor', true), '')::uuid;
  v_n     integer;
begin
  if v_actor is null then
    raise exception 'r2.actor is not set.';
  end if;

  delete from admin.user_restrictions
   where reason in (
     'Backfilled from profiles.account_status = banned',
     'Backfilled from profiles.account_status = suspended'
   );
  get diagnostics v_n = row_count;

  insert into admin.audit_log (actor_id, action, target_type, target_id, result, metadata)
  values (v_actor, 'r2_backfill_rollback', 'migration', 'r2/02a', 'success',
          jsonb_build_object('rows_removed', v_n));
end $$;

commit;
