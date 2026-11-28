import { SupabaseClient } from "@supabase/supabase-js";

/**
 * Publish-as-UniVerse and the delegation grant that controls it.
 *
 * Every call lands on a SECURITY DEFINER function that re-checks permission
 * server-side. The client never decides who may publish: `revoked_at is null`
 * is evaluated inside admin_publish_official_announcement on every call, so a
 * revoke takes effect on the very next publish.
 */

export interface OfficialPublisher {
  user_id: string;
  full_name: string | null;
  granted_by: string;
  granted_by_name: string | null;
  granted_at: string;
  revoked_at: string | null;
}

export interface OfficialPublishResult {
  ok: boolean;
  announcement_id: string;
  notified: number;
  as_official: boolean;
}

export async function listOfficialPublishers(supabase: SupabaseClient): Promise<OfficialPublisher[]> {
  const { data, error } = await supabase.rpc("admin_list_official_publishers");
  if (error) throw new Error(`Unable to load official publishers: ${error.message}`);
  return (data ?? []) as OfficialPublisher[];
}

export async function setOfficialPublisher(
  supabase: SupabaseClient,
  userId: string,
  grant: boolean
): Promise<{ ok: boolean; granted: boolean }> {
  const { data, error } = await supabase.rpc("admin_set_official_publisher", {
    p_user_id: userId,
    p_grant: grant,
  });
  if (error) throw new Error(`Unable to update the grant: ${error.message}`);
  return data as { ok: boolean; granted: boolean };
}

export async function publishAsOfficial(
  supabase: SupabaseClient,
  scope: string,
  title: string,
  body: string
): Promise<OfficialPublishResult> {
  const { data, error } = await supabase.rpc("admin_publish_official_announcement", {
    p_scope: scope,
    p_title: title,
    p_body: body,
  });
  if (error) throw new Error(`Unable to publish as UniVerse: ${error.message}`);
  return data as OfficialPublishResult;
}

/** True when this user currently holds an active grant. */
export function holdsOfficialGrant(rows: OfficialPublisher[], userId: string | null): boolean {
  if (!userId) return false;
  return rows.some((row) => row.user_id === userId && row.revoked_at === null);
}
