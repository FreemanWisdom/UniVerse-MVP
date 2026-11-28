-- =====================================================================
-- Official account - profile exclusions
-- DRAFT: NOT APPLIED
-- The official account must not appear in student discovery, search, the
-- campus member list or reputation. Each change below is MINIMAL: one added
-- predicate (or one early return) on the current live definition.
-- The campus member list is a client table query (src/services/orbit/queries.ts),
-- not an RPC, so it is handled in the frontend rather than here.
--
-- campus_chat_discover_students
--- live/campus_chat_discover_students
-- +++ draft/campus_chat_discover_students
-- @@ -21,6 +21,7 @@
--      from public.profiles p
--      where p.university = v_university
--        and p.id <> v_caller
-- +      and coalesce(p.is_official, false) = false
--        and not exists (
--          select 1 from public.blocks b
--          where (b.blocker_id=v_caller and b.blocked_id=p.id)
-- campus_chat_search_students
--- live/campus_chat_search_students
-- +++ draft/campus_chat_search_students
-- @@ -9,6 +9,7 @@
--    join public.profiles me on me.id = (select auth.uid())
--    where (select auth.uid()) is not null
--      and p.id <> (select auth.uid())
-- +    and coalesce(p.is_official, false) = false
--      and p.university is not distinct from me.university
--      and (
--        nullif(btrim(p_query), '') is null
-- award_reputation
--- live/award_reputation
-- +++ draft/award_reputation
-- @@ -5,6 +5,11 @@
--   SET search_path TO 'public'
--  AS $function$
--  begin
-- +    -- The official account never accrues reputation.
-- +    if exists (select 1 from public.profiles where id = p_user_id and is_official) then
-- +        return;
-- +    end if;
-- +
--      insert into public.reputation_events (user_id, event_type, points, source_table, source_id)
--      values (p_user_id, p_event_type, p_points, p_source_table, p_source_id);
 
-- =====================================================================

begin;

CREATE OR REPLACE FUNCTION public.campus_chat_discover_students(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, full_name text, avatar_url text, university text, department text, level text, bio text, is_verified boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_caller uuid := auth.uid();
    v_university text;
begin
    if v_caller is null then
        raise exception 'Not authenticated' using errcode = '42501';
    end if;
    -- FIX (42702): the RETURNS TABLE output parameter named "university" collided
    -- with the unqualified profiles column below. Qualify the column with an alias.
    select pr.university into v_university from public.profiles pr where pr.id = v_caller;
    if nullif(btrim(v_university),'') is null then return; end if;
    p_limit := least(greatest(coalesce(p_limit,20),1),60);
    return query
    select p.id,p.full_name,p.avatar_url,p.university,p.department,p.level,p.bio,p.is_verified
    from public.profiles p
    where p.university = v_university
      and p.id <> v_caller
      and coalesce(p.is_official, false) = false
      and not exists (
        select 1 from public.blocks b
        where (b.blocker_id=v_caller and b.blocked_id=p.id)
           or (b.blocker_id=p.id and b.blocked_id=v_caller)
      )
    order by p.full_name asc nulls last
    limit p_limit offset greatest(coalesce(p_offset,0),0);
end;
$function$;


CREATE OR REPLACE FUNCTION public.campus_chat_search_students(p_query text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, full_name text, avatar_url text, university text, department text, level text, bio text, reputation_stars numeric, is_verified boolean)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, p.full_name, p.avatar_url, p.university, p.department, p.level, p.bio, p.reputation_stars, p.is_verified
  from public.profiles p
  join public.profiles me on me.id = (select auth.uid())
  where (select auth.uid()) is not null
    and p.id <> (select auth.uid())
    and coalesce(p.is_official, false) = false
    and p.university is not distinct from me.university
    and (
      nullif(btrim(p_query), '') is null
      or p.full_name ilike '%' || btrim(p_query) || '%'
      or p.department ilike '%' || btrim(p_query) || '%'
    )
    and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = (select auth.uid()))
    )
  order by p.full_name nulls last
  limit 30;
$function$;


CREATE OR REPLACE FUNCTION public.award_reputation(p_user_id uuid, p_event_type text, p_points integer, p_source_table text DEFAULT NULL::text, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    -- The official account never accrues reputation.
    if exists (select 1 from public.profiles where id = p_user_id and is_official) then
        return;
    end if;

    insert into public.reputation_events (user_id, event_type, points, source_table, source_id)
    values (p_user_id, p_event_type, p_points, p_source_table, p_source_id);

    update public.profiles
        set reputation_stars = least(5, greatest(0,
            coalesce((select sum(points) from public.reputation_events where user_id = p_user_id), 0) / 10
        ))
        where id = p_user_id;
end;
$function$;


commit;
