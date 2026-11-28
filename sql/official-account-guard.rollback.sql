-- =====================================================================
-- Rollback for sql/official-account-guard.sql
-- DRAFT: NOT APPLIED
-- Restores the live guard byte for byte and removes the read grant.
-- =====================================================================

begin;

CREATE OR REPLACE FUNCTION public.guard_profile_client_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'admin'
AS $function$
begin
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


revoke select (is_official) on public.profiles from authenticated;

commit;
