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

/** Lists announcements visible to the signed-in student (global + own campus). */
export async function fetchActiveAnnouncements(
  supabase: SupabaseClient
): Promise<StudentAnnouncement[]> {
  const { data, error } = await supabase.rpc("get_active_announcements_v2");
  if (error) {
    throw new Error(`Unable to load announcements: ${error.message}`);
  }
  return (data ?? []) as StudentAnnouncement[];
}
