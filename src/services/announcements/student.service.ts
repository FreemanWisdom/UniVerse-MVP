import { SupabaseClient } from "@supabase/supabase-js";

/**
 * Student-facing announcements.
 *
 * Reads go through the SECURITY DEFINER RPC `get_active_announcements_v2()`
 * (sql/announcements-student-read.sql): campus scope is computed
 * server-side from the caller's profile and `published_by` is never
 * returned. There is no client grant on admin.announcements and none is
 * needed.
 */

export interface StudentAnnouncement {
  id: string;
  title: string;
  body: string;
  /** 'global' (or legacy 'platform') or 'campus:<schools.name>' */
  scope: string;
  attribution_mode: "official" | "pseudonymous";
  display_name: string | null;
  published_at: string;
  /** Set when the announcement was published as the official account. */
  author_profile_id: string | null;
  is_official: boolean;
  author_full_name: string | null;
  author_avatar_url: string | null;
}

/**
 * Lists announcements visible to the signed-in student (global + own campus).
 *
 * v2 adds the author fields the Official badge needs. It ships with
 * sql/official-account-functions.sql, which the owner applies separately, so a
 * missing v2 must not break the page: fall back to v1 and render without the
 * author. A missing function is the only case that falls back; any other
 * error is real and is surfaced.
 */
export async function fetchActiveAnnouncements(
  supabase: SupabaseClient
): Promise<StudentAnnouncement[]> {
  const v2 = await supabase.rpc("get_active_announcements_v2");
  if (!v2.error) {
    return (v2.data ?? []) as StudentAnnouncement[];
  }

  const missingFunction =
    v2.error.code === "PGRST202" || /could not find the function/i.test(v2.error.message);
  if (!missingFunction) {
    throw new Error(`Unable to load announcements: ${v2.error.message}`);
  }

  const v1 = await supabase.rpc("get_active_announcements");
  if (v1.error) {
    throw new Error(`Unable to load announcements: ${v1.error.message}`);
  }
  return ((v1.data ?? []) as Omit<
    StudentAnnouncement,
    "author_profile_id" | "is_official" | "author_full_name" | "author_avatar_url"
  >[]).map((row) => ({
    ...row,
    author_profile_id: null,
    is_official: false,
    author_full_name: null,
    author_avatar_url: null,
  }));
}
