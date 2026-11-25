-- =====================================================================
-- R2 migration 3 — atomic ban/unban write-through
-- DRAFT: NOT APPLIED
--
-- Run AFTER 01a and 02a. First behaviour change in R2.
--
-- Replaces the 3-arg admin_update_user so that ban / suspend / unban /
-- unsuspend write admin.user_restrictions AND profiles.account_status in one
-- transaction, with one audit row. Also rewrites admin_set_user_restrictions so
-- it manages `blocked` explicitly instead of leaving a stale block behind.
--
-- NOT COVERED HERE: the 2-arg admin_update_user overload. It still writes only
-- profiles.account_status and is dropped in migration 4. Until 4 lands, 3 and 4
-- must be applied in the same maintenance window.
--
-- Signature, SECURITY DEFINER and search_path are unchanged.
-- =====================================================================

begin;

create or replace function public.admin_update_user(
  p_user_id uuid,
  p_action text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = admin, public, pg_catalog
as $function$
declare
  target_school uuid;
  current_role text;
  v_super_admins integer;
begin
  if not admin.is_admin() then
    raise exception 'admin_access_required';
  end if;

  select s.id into target_school
    from public.profiles p
    left join public.schools s on lower(s.name) = lower(p.university)
   where p.id = p_user_id
   limit 1;

  if admin.role_name() not in ('super_admin','platform_admin')
     and not admin.can_manage(target_school) then
    raise exception 'school_scope_denied';
  end if;

  -- Lockout guards: only for the two actions that remove access.
  if p_action in ('ban','suspend') then
    if p_user_id = auth.uid() then
      raise exception 'self_action_denied';
    end if;
    if exists (
      select 1 from admin.members m join admin.roles r on r.id = m.role_id
       where m.user_id = p_user_id and m.is_active and r.name = 'super_admin'
    ) then
      select count(*) into v_super_admins
        from admin.members m join admin.roles r on r.id = m.role_id
       where m.is_active and r.name = 'super_admin';
      if v_super_admins <= 1 then
        raise exception 'last_super_admin';
      end if;
    end if;
  end if;

  if p_action = 'verify' then
    update public.profiles set is_verified = true where id = p_user_id;

  elsif p_action = 'unverify' then
    update public.profiles set is_verified = false where id = p_user_id;

  elsif p_action = 'student_verify' then
    update public.profiles set student_verified = true where id = p_user_id;

  elsif p_action = 'student_unverify' then
    update public.profiles set student_verified = false where id = p_user_id;

  elsif p_action = 'suspend' then
    update public.profiles
       set account_status = 'suspended', admin_note = coalesce(p_note, admin_note)
     where id = p_user_id;
    insert into admin.user_restrictions
      (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
       blocked, reason, expires_at, updated_by, updated_at)
    values (p_user_id, false, false, false, false, false,
            false, coalesce(p_note, 'Suspended by administrator'), null, auth.uid(), now())
    on conflict (user_id) do update
      set blocked = false,
          can_post = false, can_message = false, can_upload = false,
          can_use_whisper = false, can_marketplace = false,
          expires_at = null,
          reason = coalesce(p_note, excluded.reason),
          updated_by = auth.uid(),
          updated_at = now();

  elsif p_action = 'unsuspend' then
    update public.profiles
       set account_status = 'active', admin_note = coalesce(p_note, admin_note)
     where id = p_user_id;
    insert into admin.user_restrictions
      (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
       blocked, reason, expires_at, updated_by, updated_at)
    values (p_user_id, true, true, true, true, true,
            false, coalesce(p_note, 'Suspension lifted'), null, auth.uid(), now())
    on conflict (user_id) do update
      set blocked = false,
          can_post = true, can_message = true, can_upload = true,
          can_use_whisper = true, can_marketplace = true,
          expires_at = null,
          reason = coalesce(p_note, excluded.reason),
          updated_by = auth.uid(),
          updated_at = now();

  elsif p_action = 'ban' then
    update public.profiles
       set account_status = 'banned', admin_note = coalesce(p_note, admin_note)
     where id = p_user_id;
    insert into admin.user_restrictions
      (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
       blocked, reason, expires_at, updated_by, updated_at)
    values (p_user_id, false, false, false, false, false,
            true, coalesce(p_note, 'Banned by administrator'), null, auth.uid(), now())
    on conflict (user_id) do update
      set blocked = true,
          can_post = false, can_message = false, can_upload = false,
          can_use_whisper = false, can_marketplace = false,
          expires_at = null,
          reason = coalesce(p_note, excluded.reason),
          updated_by = auth.uid(),
          updated_at = now();

  elsif p_action = 'unban' then
    update public.profiles
       set account_status = 'active', admin_note = coalesce(p_note, admin_note)
     where id = p_user_id;
    insert into admin.user_restrictions
      (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
       blocked, reason, expires_at, updated_by, updated_at)
    values (p_user_id, true, true, true, true, true,
            false, coalesce(p_note, 'Ban lifted'), null, auth.uid(), now())
    on conflict (user_id) do update
      set blocked = false,
          can_post = true, can_message = true, can_upload = true,
          can_use_whisper = true, can_marketplace = true,
          expires_at = null,
          reason = coalesce(p_note, excluded.reason),
          updated_by = auth.uid(),
          updated_at = now();

  elsif p_action = 'restrict' then
    update public.profiles
       set account_status = 'restricted', admin_note = coalesce(p_note, admin_note)
     where id = p_user_id;

  elsif p_action = 'unrestrict' then
    update public.profiles
       set account_status = 'active', admin_note = coalesce(p_note, admin_note)
     where id = p_user_id;

  else
    raise exception 'invalid_user_action';
  end if;

  if not found then
    raise exception 'user_not_found';
  end if;

  perform admin.write_audit(
    'user_' || p_action, 'user', p_user_id::text, 'success',
    jsonb_build_object('note', p_note)
  );

  return jsonb_build_object('ok', true, 'action', p_action);
end;
$function$;

-- ---------------------------------------------------------------------
-- admin_set_user_restrictions: the capability editor, not the ban switch.
-- It now sets blocked = false explicitly, so editing capabilities can never
-- silently leave a stale block (or silently lift one). On a banned subject it
-- refuses, and points at the ban path instead.
-- ---------------------------------------------------------------------
create or replace function public.admin_set_user_restrictions(
  p_user_id uuid,
  p_can_post boolean,
  p_can_message boolean,
  p_can_upload boolean,
  p_can_use_whisper boolean,
  p_can_marketplace boolean,
  p_reason text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = admin, public, pg_catalog
as $function$
begin
  if not admin.is_admin() then
    raise exception 'admin_access_required';
  end if;

  if exists (
    select 1 from public.profiles p
     where p.id = p_user_id and p.account_status = 'banned'
  ) then
    raise exception 'subject_is_banned_use_ban_action';
  end if;

  insert into admin.user_restrictions
    (user_id, can_post, can_message, can_upload, can_use_whisper, can_marketplace,
     blocked, reason, expires_at, updated_by, updated_at)
  values (p_user_id, p_can_post, p_can_message, p_can_upload, p_can_use_whisper,
          p_can_marketplace, false, p_reason, p_expires_at, auth.uid(), now())
  on conflict (user_id) do update
    set can_post = excluded.can_post,
        can_message = excluded.can_message,
        can_upload = excluded.can_upload,
        can_use_whisper = excluded.can_use_whisper,
        can_marketplace = excluded.can_marketplace,
        blocked = false,
        reason = excluded.reason,
        expires_at = excluded.expires_at,
        updated_by = auth.uid(),
        updated_at = now();

  perform admin.write_audit(
    'update_user_restrictions', 'user', p_user_id::text, 'success',
    jsonb_build_object('reason', p_reason, 'expires_at', p_expires_at, 'blocked', false)
  );

  return jsonb_build_object('ok', true);
end;
$function$;

commit;
