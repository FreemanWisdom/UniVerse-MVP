-- =====================================================================
-- Official account - functions
-- DRAFT: NOT APPLIED
--
-- Four functions, all SECURITY DEFINER with a pinned search_path, EXECUTE
-- revoked from PUBLIC and anon, granted to authenticated, authorisation
-- checked inside, failing closed.
--
-- get_active_announcements_v2 reuses the EXACT scope filter of the live
-- get_active_announcements. Unified diff:
--
--- live/get_active_announcements
-- +++ draft/get_active_announcements_v2
-- @@ -1,5 +1,5 @@
-- -CREATE OR REPLACE FUNCTION public.get_active_announcements()
-- - RETURNS TABLE(id uuid, title text, body text, scope text, attribution_mode text, display_name text, published_at timestamp with time zone)
-- +CREATE OR REPLACE FUNCTION public.get_active_announcements_v2()
-- + RETURNS TABLE(id uuid, title text, body text, scope text, attribution_mode text, display_name text, published_at timestamp with time zone, author_profile_id uuid, is_official boolean, author_full_name text, author_avatar_url text)
--   LANGUAGE plpgsql
--   STABLE SECURITY DEFINER
--   SET search_path TO 'public', 'pg_catalog'
-- @@ -23,8 +23,13 @@
--      a.scope::text,
--      a.attribution_mode::text,
--      coalesce(a.display_name, 'UniVerse Team')::text,
-- -    a.published_at
-- +    a.published_at,
-- +    a.author_profile_id,
-- +    coalesce(pr.is_official, false),
-- +    pr.full_name::text,
-- +    pr.avatar_url::text
--    from admin.announcements a
-- +  left join public.profiles pr on pr.id = a.author_profile_id
--    where a.is_active
--      and (
--        a.scope in ('global', 'platform')
-- =====================================================================

begin;

CREATE OR REPLACE FUNCTION public.admin_set_official_publisher(p_user_id uuid, p_grant boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'admin', 'public', 'pg_catalog'
AS $function$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode='42501';
  end if;
  -- Only an active super admin may grant or revoke.
  if not (admin.is_super_admin() or admin._is_active_super_admin(auth.uid())) then
    raise exception 'super_admin_required' using errcode='42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode='22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'unknown_user' using errcode='22023';
  end if;
  -- Only an active admin member can hold the delegation.
  if not exists (
    select 1 from admin.members m
    where m.user_id = p_user_id and m.is_active
  ) then
    raise exception 'grantee_not_active_admin' using errcode='22023';
  end if;
  -- The official account itself can never be granted publish rights.
  if exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.is_official
  ) then
    raise exception 'cannot_grant_official_account' using errcode='22023';
  end if;

  if p_grant then
    -- user_id is the primary key, so a re-grant after a revoke must upsert.
    insert into admin.official_publishers (user_id, granted_by, granted_at, revoked_at)
    values (p_user_id, auth.uid(), now(), null)
    on conflict (user_id) do update
      set granted_by = excluded.granted_by,
          granted_at = now(),
          revoked_at = null;
  else
    update admin.official_publishers
       set revoked_at = now()
     where user_id = p_user_id and revoked_at is null;
    if not found then
      raise exception 'not_granted';
    end if;
  end if;

  perform admin.write_audit(
    case when p_grant then 'grant_official_publisher' else 'revoke_official_publisher' end,
    'user', p_user_id::text, 'success',
    jsonb_build_object('granted', p_grant));

  return jsonb_build_object('ok', true, 'user_id', p_user_id, 'granted', p_grant);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_official_publishers()
 RETURNS TABLE(user_id uuid, full_name text, granted_by uuid, granted_by_name text, granted_at timestamp with time zone, revoked_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'admin', 'public', 'pg_catalog'
AS $function$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode='42501';
  end if;
  if not admin.is_admin() then
    raise exception 'admin_access_required' using errcode='42501';
  end if;

  -- Super admins see the whole roster; every other admin sees only their own
  -- row, which is how the publish UI knows whether to offer the toggle. The
  -- authorisation is still "admin", so no non-admin learns anything.
  return query
  select op.user_id,
         p.full_name::text,
         op.granted_by,
         g.full_name::text,
         op.granted_at,
         op.revoked_at
  from admin.official_publishers op
  left join public.profiles p on p.id = op.user_id
  left join public.profiles g on g.id = op.granted_by
  where (admin.is_super_admin() or admin._is_active_super_admin(auth.uid()))
     or op.user_id = auth.uid()
  order by (op.revoked_at is null) desc, op.granted_at desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_publish_official_announcement(p_scope text, p_title text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'admin', 'public', 'pg_catalog'
AS $function$
declare
  aid uuid;
  v_scope text;
  v_official uuid;
  v_recipients int;
begin
  if not admin.is_admin() then raise exception 'admin_access_required'; end if;

  -- Delegation is checked on every publish, with no caching, so a revoke takes
  -- effect on the very next call. Super admins are NOT implicitly allowed.
  if not exists (
    select 1 from admin.official_publishers op
    where op.user_id = auth.uid() and op.revoked_at is null
  ) then
    raise exception 'official_publish_not_granted' using errcode='42501';
  end if;

  if length(trim(coalesce(p_title,''))) = 0 or length(trim(coalesce(p_body,''))) = 0 then
    raise exception 'announcement_required';
  end if;

  -- Same scope whitelist as admin_publish_announcement.
  if p_scope in ('global','platform') then
    v_scope := 'global';
  elsif p_scope like 'campus:%' and length(p_scope) > 7 then
    if not exists (select 1 from public.schools s where s.name = substr(p_scope, 8)) then
      raise exception 'unknown_campus_scope';
    end if;
    v_scope := p_scope;
  else
    raise exception 'invalid_announcement_scope';
  end if;

  -- Resolved from the flag, never a hardcoded id.
  select p.id into v_official from public.profiles p where p.is_official order by p.id limit 1;
  if v_official is null then
    raise exception 'official_account_missing';
  end if;

  -- published_by stays the REAL admin; author_profile_id carries the official identity.
  insert into admin.announcements (scope, title, body, published_by, attribution_mode, display_name, author_profile_id)
  values (v_scope, trim(p_title), trim(p_body), auth.uid(), 'official', 'UniVerse', v_official)
  returning id into aid;

  perform admin.write_audit(
    'publish_announcement', 'announcement', aid::text, 'success',
    jsonb_build_object('scope', v_scope, 'attribution_mode', 'official',
                       'display_name', 'UniVerse', 'as_official', true,
                       'author_profile_id', v_official));

  -- Same fan-out shape as admin_publish_announcement, minus the official account.
  insert into public.notifications (user_id, type, title, body, link, is_read, created_at)
  select p.id, 'announcement', trim(p_title), left(trim(p_body), 160), '/announcements', false, now()
  from public.profiles p
  where p.id <> v_official
    and case when v_scope = 'global' then true
             else p.university = substr(v_scope, 8) end;
  get diagnostics v_recipients = row_count;

  return jsonb_build_object('ok', true, 'announcement_id', aid,
                            'notified', v_recipients, 'as_official', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_active_announcements_v2()
 RETURNS TABLE(id uuid, title text, body text, scope text, attribution_mode text, display_name text, published_at timestamp with time zone, author_profile_id uuid, is_official boolean, author_full_name text, author_avatar_url text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_university text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select p.university into v_university
  from public.profiles p
  where p.id = auth.uid();

  return query
  select
    a.id,
    a.title::text,
    a.body::text,
    a.scope::text,
    a.attribution_mode::text,
    coalesce(a.display_name, 'UniVerse Team')::text,
    a.published_at,
    a.author_profile_id,
    coalesce(pr.is_official, false),
    pr.full_name::text,
    pr.avatar_url::text
  from admin.announcements a
  left join public.profiles pr on pr.id = a.author_profile_id
  where a.is_active
    and (
      a.scope in ('global', 'platform')
      or (v_university is not null and a.scope = 'campus:' || v_university)
    )
  order by a.published_at desc
  limit 50;
end;$function$;

revoke all on function public.admin_set_official_publisher(uuid, boolean) from public, anon;
grant execute on function public.admin_set_official_publisher(uuid, boolean) to authenticated;
revoke all on function public.admin_list_official_publishers() from public, anon;
grant execute on function public.admin_list_official_publishers() to authenticated;
revoke all on function public.admin_publish_official_announcement(text, text, text) from public, anon;
grant execute on function public.admin_publish_official_announcement(text, text, text) to authenticated;
revoke all on function public.get_active_announcements_v2() from public, anon;
grant execute on function public.get_active_announcements_v2() to authenticated;

commit;
