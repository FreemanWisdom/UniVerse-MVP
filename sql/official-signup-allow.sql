-- =====================================================================
-- Official account - time-boxed signup exception
-- DRAFT: NOT APPLIED
-- Purpose: public.enforce_verified_student_signup rejects any auth.users row
-- without a valid university, so the official account cannot be created while
-- it is in place. This adds ONE narrow exception, mirroring the existing
-- admin-console exception in style.
--
-- WINDOW: apply this, create the account through the Auth admin API, set
-- profiles.is_official and full_name with service-role SQL, then apply
-- official-signup-revert.sql and verify its md5 matches the original.
-- Do not leave this in place. Do not use any other email.
--
-- Live definition md5 BEFORE: 83a43febac283dbf0c93506604d21f77
-- Restored md5 AFTER revert must equal the same value.
--
-- Unified diff against the live definition:
--
--- live/enforce_verified_student_signup
-- +++ draft/enforce_verified_student_signup
-- @@ -18,6 +18,14 @@
   -- admin privileges separately by the protected admin-key-login function.
--    if lower(coalesce(new.email,'')) = 'admin-console@universeicos.app'
--       and (v_meta->>'admin_console') = 'true' then
-- +    new.raw_user_meta_data := jsonb_set(v_meta, '{student_verified}', 'false'::jsonb, true);
-- +    return new;
-- +  end if;
-- +
-- +  -- TEMPORARY, owner-supervised window: the platform-official account.
-- +  -- Removed by official-signup-revert.sql immediately after the account exists.
-- +  if lower(coalesce(new.email,'')) = 'official@universeicos.app'
-- +     and (v_meta->>'official_account') = 'true' then
--      new.raw_user_meta_data := jsonb_set(v_meta, '{student_verified}', 'false'::jsonb, true);
--      return new;
--    end if;
-- =====================================================================

begin;

CREATE OR REPLACE FUNCTION public.enforce_verified_student_signup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_meta jsonb;
  v_school_id uuid;
  v_school_name text;
  v_university text;
begin
  v_meta := coalesce(new.raw_user_meta_data, '{}'::jsonb);

  -- Dedicated server-created admin console account. This is the only
  -- non-student account permitted through this student-signup trigger.
  -- The account still receives a normal Supabase Auth record and is granted
  -- admin privileges separately by the protected admin-key-login function.
  if lower(coalesce(new.email,'')) = 'admin-console@universeicos.app'
     and (v_meta->>'admin_console') = 'true' then
    new.raw_user_meta_data := jsonb_set(v_meta, '{student_verified}', 'false'::jsonb, true);
    return new;
  end if;

  -- TEMPORARY, owner-supervised window: the platform-official account.
  -- Removed by official-signup-revert.sql immediately after the account exists.
  if lower(coalesce(new.email,'')) = 'official@universeicos.app'
     and (v_meta->>'official_account') = 'true' then
    new.raw_user_meta_data := jsonb_set(v_meta, '{student_verified}', 'false'::jsonb, true);
    return new;
  end if;

  v_university := nullif(btrim(v_meta->>'university'), '');

  if new.email is null or btrim(new.email) = '' then
    raise exception using errcode='22023', message='A valid student email is required';
  end if;

  if v_university is null then
    raise exception using errcode='22023', message='Please select your university';
  end if;

  if nullif(v_meta->>'student_school_id', '') is not null then
    begin
      v_school_id := (v_meta->>'student_school_id')::uuid;
    exception when invalid_text_representation then
      v_school_id := null;
    end;
  end if;

  if v_school_id is not null then
    select s.name into v_school_name
    from public.schools s
    where s.id = v_school_id
      and s.verification_enabled = true;
  end if;

  if v_school_name is null then
    select s.id, s.name
      into v_school_id, v_school_name
    from public.schools s
    where s.verification_enabled = true
      and lower(btrim(s.name)) = lower(v_university)
    limit 1;
  end if;

  if v_school_name is null then
    raise exception using errcode='22023', message='Selected university is unavailable';
  end if;

  new.raw_user_meta_data := jsonb_set(
    jsonb_set(v_meta, '{student_verified}', 'false'::jsonb, true),
    '{university}',
    to_jsonb(v_school_name),
    true
  );

  return new;
end;
$function$;


commit;
