-- =====================================================================
-- Rollback for sql/official-account-seed.sql
-- DRAFT: NOT APPLIED
-- =====================================================================

begin;

delete from admin.official_publishers where user_id = '<OWNER_USER_ID>'::uuid;

commit;
