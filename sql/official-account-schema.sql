-- =====================================================================
-- Official "UniVerse" account — schema
-- DRAFT: NOT APPLIED
--
-- Adds the official flag, the announcement author reference and the
-- delegated-publisher grants table. No behaviour changes on its own.
-- =====================================================================

begin;

-- 1) The flag. is_verified means "email confirmed" and student_verified means
--    "campus verified", so neither can carry "official". A unique partial index
--    guarantees at most one official account, which is also how code resolves
--    the id without hardcoding a UUID.
alter table public.profiles
  add column if not exists is_official boolean not null default false;

create unique index if not exists profiles_one_official
  on public.profiles ((is_official))
  where is_official;

comment on column public.profiles.is_official is
  'Platform-official account marker (the UniVerse account). Only service-role/SQL may set it; see guard_profile_client_mutation.';

-- 2) Who an announcement was authored as, separate from who pressed publish.
--    published_by keeps the real admin.
alter table admin.announcements
  add column if not exists author_profile_id uuid references public.profiles(id);

comment on column admin.announcements.author_profile_id is
  'Profile the announcement is attributed to (the official account), when published as UniVerse. published_by remains the real acting admin.';

-- 3) Delegated publish-as-UniVerse grants. RLS on, no policies: reachable only
--    through the SECURITY DEFINER functions.
create table if not exists admin.official_publishers (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

alter table admin.official_publishers enable row level security;
revoke all on table admin.official_publishers from public, anon, authenticated;

comment on table admin.official_publishers is
  'Admins allowed to publish announcements as the official account. Active when revoked_at is null. Super admins are NOT implicitly allowed.';

commit;
