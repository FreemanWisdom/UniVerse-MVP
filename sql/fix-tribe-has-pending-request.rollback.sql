-- =====================================================================
-- Rollback for sql/fix-tribe-has-pending-request.sql
-- Restores the exact pre-fix definition and grants, read from the live
-- catalog on 21 Nov 2026 (read-only query, not reconstructed from memory).
--
-- Definition before the fix:
--   SECURITY DEFINER, SET search_path TO 'public', LANGUAGE sql, body =
--   "select exists (select 1 from public.tribe_join_requests r where
--    r.tribe_id = p_tribe_id and r.user_id = p_user_id and r.status = 'pending')"
-- Grants before the fix: no explicit grants — EXECUTE inherited from PUBLIC,
--   which made anon, authenticated and service_role all able to execute it.
-- =====================================================================

begin;

create or replace function public.tribe_has_pending_request(p_tribe_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1 from public.tribe_join_requests r
    where r.tribe_id = p_tribe_id and r.user_id = p_user_id and r.status = 'pending'
  );
$function$;

-- Restore the inherited-PUBLIC grant and drop the explicit role grants added
-- by the fix, so the privilege set matches the pre-fix state exactly.
revoke execute on function public.tribe_has_pending_request(uuid, uuid) from authenticated, service_role;
grant execute on function public.tribe_has_pending_request(uuid, uuid) to public;

commit;
