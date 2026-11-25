-- =====================================================================
-- Rollback for R2 migration 1 — inert preparation
-- DRAFT: NOT APPLIED
--
-- Safe only while nothing depends on the predicate. If any policy, RPC or
-- function already references public.account_active, dropping it breaks them:
-- check first with the query at the bottom.
-- =====================================================================

begin;

revoke all on function public.account_active() from authenticated, service_role;
revoke all on function public.account_active(uuid) from service_role;

drop function if exists public.account_active();
drop function if exists public.account_active(uuid);

alter table admin.user_restrictions drop column if exists blocked;

commit;

-- Pre-flight (run first; any row returned means do not run this rollback):
--   select p.proname, n.nspname
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where p.prosrc ilike '%account_active%'
--     and p.proname <> 'account_active';
--   select schemaname, tablename, policyname
--   from pg_policies
--   where coalesce(qual,'')||coalesce(with_check,'') ilike '%account_active%';
