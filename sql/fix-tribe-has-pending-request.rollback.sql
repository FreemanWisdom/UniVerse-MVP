-- =====================================================================
-- Rollback for sql/fix-tribe-has-pending-request.sql
-- Restores the exact pre-fix definition and grants, read from the live
-- catalog on 21 Nov 2026 (read-only query, not reconstructed from memory).
--
-- Definition before the fix:
--   SECURITY DEFINER, SET search_path TO 'public', LANGUAGE sql, body =
--   "select exists (select 1 from public.tribe_join_requests r where
--    r.tribe_id = p_tribe_id and r.user_id = p_user_id and r.status = 'pending')"
-- Grants before the fix (read from the live catalog on 21 Nov 2026): EXPLICIT
--   grants to anon, authenticated and service_role, PLUS PUBLIC — so the
--   privilege was held both directly and through the PUBLIC default.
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

-- Restore the pre-fix privilege set: PUBLIC plus the explicit anon,
-- authenticated and service_role grants.
grant execute on function public.tribe_has_pending_request(uuid, uuid) to public, anon, authenticated, service_role;

commit;
