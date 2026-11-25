-- =====================================================================
-- R2 migration 1 — inert preparation
-- DRAFT: NOT APPLIED
--
-- Adds the enforcement flag and the predicate, and enforces nothing yet:
-- `blocked` defaults to false, no policy or RPC calls account_active().
-- Safe to apply alone; safe to roll back alone.
--
-- Verified before drafting (25 Nov 2026, read-only):
--   admin.user_restrictions: PK (user_id), FK -> auth.users ON DELETE CASCADE,
--   1 row, all capability flags true, no expiry, subject status 'active'.
--   public.account_active does not exist. admin.user_restrictions.blocked
--   does not exist.
-- =====================================================================

begin;

-- 1) The flag. Default false means every existing row keeps today's behaviour.
alter table admin.user_restrictions
  add column if not exists blocked boolean not null default false;

comment on column admin.user_restrictions.blocked is
  'R2: hard block. true = no protected reads or writes. Expiry is honoured by public.account_active().';

-- 2) The predicate, explicit-argument form. Service role only: this variant can
--    be asked about ANY user, so exposing it to authenticated would let any
--    signed-in user probe whether another account is blocked.
create or replace function public.account_active(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, admin, pg_temp
as $function$
declare
  v_blocked boolean;
begin
  -- Fail closed: no identity means no access.
  if p_user_id is null then
    return false;
  end if;

  -- An identity whose profile row is gone is an inconsistent state: deny.
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    return false;
  end if;

  -- Missing row => not restricted => allowed. A block that has expired is not
  -- a block: expiry is evaluated here, so no cleanup job is required.
  select (r.blocked and (r.expires_at is null or r.expires_at > now()))
    into v_blocked
    from admin.user_restrictions r
   where r.user_id = p_user_id;

  return coalesce(v_blocked, false) = false;
exception
  when others then
    -- Any evaluation failure denies rather than falling open.
    return false;
end;
$function$;

-- 3) The client form. No arguments, so a caller cannot ask about anyone else.
create or replace function public.account_active()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, admin, pg_temp
as $function$
  select public.account_active(auth.uid());
$function$;

-- 4) Grants. Both functions are created with PUBLIC EXECUTE by default, which
--    must be removed before anything else touches them.
revoke all on function public.account_active(uuid) from public, anon, authenticated;
grant execute on function public.account_active(uuid) to service_role;

revoke all on function public.account_active() from public, anon;
grant execute on function public.account_active() to authenticated, service_role;

commit;

-- No index is added: admin.user_restrictions has a primary key on user_id and
-- one row per user, so the lookup is already an index probe.
