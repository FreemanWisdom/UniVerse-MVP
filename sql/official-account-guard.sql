-- =====================================================================
-- Official account - client-write guard + read grant
-- DRAFT: NOT APPLIED
--
-- Problem: authenticated holds TABLE-LEVEL INSERT/UPDATE on public.profiles
-- (SELECT is column-granted), so a new column is client-writable by default.
-- guard_profile_client_mutation also returns early for admins, so an admin
-- session could set is_official directly.
--
-- Change: force is_official on every session that has an auth.uid(), before
-- the admin early-return. Only service-role/SQL (auth.uid() is null) may set it.
-- Nothing else in the function changes.
--
-- Unified diff against the live definition (md5 b85b1cdabeca823e257a60ee57ff9756):
--
--- live/guard_profile_client_mutation
-- +++ draft/guard_profile_client_mutation
-- @@ -5,6 +5,16 @@
--   SET search_path TO 'pg_catalog', 'public', 'admin'
--  AS $function$
--  begin
-- +  -- Official flag: only service-role/SQL (auth.uid() is null) may change it.
-- +  -- Deliberately placed BEFORE the admin early-return: admins are not exempt.
-- +  if auth.uid() is not null then
-- +    if tg_op = 'INSERT' then
-- +      new.is_official := false;
-- +    else
-- +      new.is_official := old.is_official;
-- +    end if;
-- +  end if;
-- +
--    if auth.uid() is null or admin.is_admin() then
--      return new;
--    end if;
-- =====================================================================

begin;

CREATE OR REPLACE FUNCTION public.guard_profile_client_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'admin'
AS $function$
begin
  -- Official flag: only service-role/SQL (auth.uid() is null) may change it.
  -- Deliberately placed BEFORE the admin early-return: admins are not exempt.
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.is_official := false;
    else
      new.is_official := old.is_official;
    end if;
  end if;

  if auth.uid() is null or admin.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.id <> auth.uid() then
      raise exception 'profile_owner_required' using errcode='42501';
    end if;
    new.is_verified := false;
    new.student_verified := false;
    new.wallet_balance := 0;
    new.reputation_stars := 0;
    new.account_status := 'active';
    new.admin_note := null;
  elsif tg_op = 'UPDATE' then
    new.id := old.id;
    new.university := old.university;
    new.is_verified := old.is_verified;
    new.student_verified := old.student_verified;
    new.wallet_balance := old.wallet_balance;
    new.reputation_stars := old.reputation_stars;
    new.account_status := old.account_status;
    new.admin_note := old.admin_note;
  end if;
  return new;
end;
$function$;


-- The badge needs to render, so the flag must be selectable.
grant select (is_official) on public.profiles to authenticated;

commit;
