-- =====================================================================
-- Rollback for R2 migration 3 — ban/unban write-through
-- DRAFT: NOT APPLIED
--
-- Restores the exact pre-R2 bodies of both functions, read from the live
-- catalog on 25 Nov 2026 (pg_proc.prosrc). Signatures, SECURITY DEFINER and
-- search_path are unchanged by this rollback.
--
-- This does NOT undo restriction rows written by the ban path. If the goal is a
-- clean return to pre-R2 behaviour, run 02a's rollback after this one.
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
declare target_school uuid; current_role text;
begin
 if not admin.is_admin() then raise exception 'admin_access_required'; end if;
 select s.id into target_school from public.profiles p left join public.schools s on lower(s.name)=lower(p.university) where p.id=p_user_id limit 1;
 if admin.role_name() not in ('super_admin','platform_admin') and not admin.can_manage(target_school) then raise exception 'school_scope_denied'; end if;
 if p_action='verify' then update public.profiles set is_verified=true where id=p_user_id;
 elsif p_action='unverify' then update public.profiles set is_verified=false where id=p_user_id;
 elsif p_action='student_verify' then update public.profiles set student_verified=true where id=p_user_id;
 elsif p_action='student_unverify' then update public.profiles set student_verified=false where id=p_user_id;
 elsif p_action='suspend' then update public.profiles set account_status='suspended',admin_note=coalesce(p_note,admin_note) where id=p_user_id;
 elsif p_action='unsuspend' then update public.profiles set account_status='active',admin_note=coalesce(p_note,admin_note) where id=p_user_id;
 elsif p_action='ban' then update public.profiles set account_status='banned',admin_note=coalesce(p_note,admin_note) where id=p_user_id;
 elsif p_action='restrict' then update public.profiles set account_status='restricted',admin_note=coalesce(p_note,admin_note) where id=p_user_id;
 elsif p_action='unrestrict' then update public.profiles set account_status='active',admin_note=coalesce(p_note,admin_note) where id=p_user_id;
 else raise exception 'invalid_user_action'; end if;
 if not found then raise exception 'user_not_found'; end if;
 perform admin.write_audit('user_'||p_action,'user',p_user_id::text,'success',jsonb_build_object('note',p_note));
 return jsonb_build_object('ok',true,'action',p_action);
end;
$function$;

create or replace function public.admin_set_user_restrictions(
  p_user_id uuid,
  p_can_post boolean,
  p_can_message boolean,
  p_can_upload boolean,
  p_can_use_whisper boolean,
  p_can_marketplace boolean,
  p_reason text default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = admin, public, pg_catalog
as $function$
begin if not admin.is_admin() then raise exception 'admin_access_required'; end if; insert into admin.user_restrictions(user_id,can_post,can_message,can_upload,can_use_whisper,can_marketplace,reason,expires_at,updated_by,updated_at) values(p_user_id,p_can_post,p_can_message,p_can_upload,p_can_use_whisper,p_can_marketplace,p_reason,p_expires_at,auth.uid(),now()) on conflict(user_id) do update set can_post=excluded.can_post,can_message=excluded.can_message,can_upload=excluded.can_upload,can_use_whisper=excluded.can_use_whisper,can_marketplace=excluded.can_marketplace,reason=excluded.reason,expires_at=excluded.expires_at,updated_by=auth.uid(),updated_at=now(); perform admin.write_audit('update_user_restrictions','user',p_user_id::text,'success',jsonb_build_object('reason',p_reason,'expires_at',p_expires_at)); return jsonb_build_object('ok',true); end;
$function$;

commit;
