-- =====================================================================
-- Rollback for sql/official-account-schema.sql
-- DRAFT: NOT APPLIED
-- Run only after the dependent functions have been rolled back.
-- =====================================================================

begin;

drop table if exists admin.official_publishers;

alter table admin.announcements drop column if exists author_profile_id;
alter table public.profiles drop column if exists is_official;

commit;
