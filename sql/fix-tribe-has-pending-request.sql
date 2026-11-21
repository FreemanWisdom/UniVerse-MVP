-- =====================================================================
-- Fix: public.tribe_has_pending_request leaked pending-join status to anon
-- Status: APPLIED to production on 21 Nov 2026 as migration
--   fix_tribe_has_pending_request_owner_only (applied without the begin/commit
--   wrapper, which the migration runner provides). Do not run again.
-- Date: 21 Nov 2026. Basis: audit-pw/INDEPENDENT-ASSESSMENT.md (finding C5).
--
-- Current state (read from the live catalog, read-only):
--   SECURITY DEFINER, SET search_path TO 'public', LANGUAGE sql,
--   signature (p_tribe_id uuid, p_user_id uuid), returns boolean.
--   It checks no identity, and EXECUTE was inherited from PUBLIC, so `anon`
--   could ask "does user B have a pending request to tribe T?".
--
-- Callers (repo grep + live catalog):
--   The only live referrer is the INSERT policy
--   tribe_join_requests."same-campus students can request to join", which
--   calls tribe_has_pending_request(tribe_join_requests.tribe_id, auth.uid()).
--   p_user_id is therefore always the caller's own id. No caller in src/,
--   sql/, dashboard.html, index.html or non-mvp-campus.html passes any
--   other user id.
--
-- SECURITY DEFINER is retained deliberately: public.tribe_join_requests has
-- FORCE ROW LEVEL SECURITY, so the owner is subject to its policies and a
-- plain invoker function could not see another user's request row.
-- =====================================================================

begin;

-- 1) Same signature, same return type, same language and search_path.
--    New rule: answer only when the caller is authenticated AND is either the
--    subject of the question or the creator of the tribe. Fails closed.
create or replace function public.tribe_has_pending_request(p_tribe_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path to 'public'
as $function$
  select
    auth.uid() is not null
    and (
      p_user_id = auth.uid()
      or exists (
        select 1
        from public.tribes t
        where t.id = p_tribe_id
          and t.creator_id = auth.uid()
      )
    )
    and exists (
      select 1
      from public.tribe_join_requests r
      where r.tribe_id = p_tribe_id
        and r.user_id = p_user_id
        and r.status = 'pending'
    );
$function$;

-- 2) Remove the inherited PUBLIC grant that let anon call it; keep the
--    authenticated app path and service_role working.
revoke execute on function public.tribe_has_pending_request(uuid, uuid) from public, anon;
grant execute on function public.tribe_has_pending_request(uuid, uuid) to authenticated, service_role;

commit;
