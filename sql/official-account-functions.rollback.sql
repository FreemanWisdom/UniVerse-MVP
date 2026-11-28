-- =====================================================================
-- Rollback for sql/official-account-functions.sql
-- DRAFT: NOT APPLIED
-- Drops the four functions. The old read path is untouched throughout.
-- =====================================================================

begin;

drop function if exists public.admin_publish_official_announcement(text, text, text);
drop function if exists public.admin_list_official_publishers();
drop function if exists public.admin_set_official_publisher(uuid, boolean);
drop function if exists public.get_active_announcements_v2();

commit;
