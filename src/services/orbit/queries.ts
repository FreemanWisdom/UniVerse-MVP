import type { SupabaseClient } from "@supabase/supabase-js";
import { ORBIT_COMMENT_PAGE_SIZE, ORBIT_PAGE_SIZE, ORBIT_SHARES_TRACKED } from "@/features/orbit/orbit.constants";
import type { OrbitComment, OrbitFeedCursor, OrbitPageResult, OrbitPost, OrbitProfileSummary } from "@/features/orbit/orbit.types";

const PROFILE_FIELDS = "id, full_name, avatar_url, university, department, level, bio";

async function hydratePosts(supabase: SupabaseClient, rows: Record<string, unknown>[], userId: string): Promise<OrbitPost[]> {
  const postIds = rows.map((row) => String(row.id));
  const posterIds = [...new Set(rows.map((row) => String(row.poster_id)))];
  // Share counts come from the phase4 orbit_post_shares table, which only
  // exists once its migration is applied. ORBIT_SHARES_TRACKED gates the query
  // (kept false pre-migration so no 404s hit the console); shares count as 0.
  const sharesPromise = ORBIT_SHARES_TRACKED
    ? (async (): Promise<{ post_id: string }[]> => {
        try {
          const { data } = await supabase.from("orbit_post_shares").select("post_id").in("post_id", postIds);
          return (data ?? []) as { post_id: string }[];
        } catch {
          return [];
        }
      })()
    : Promise.resolve([] as { post_id: string }[]);
  const [{ data: likes }, shares, { data: comments }, { data: profiles }] = await Promise.all([
    supabase.from("orbit_post_likes").select("post_id, user_id").in("post_id", postIds),
    sharesPromise,
    supabase.from("orbit_comments").select("post_id").in("post_id", postIds).is("deleted_at", null),
    supabase.from("profiles").select(PROFILE_FIELDS).in("id", posterIds),
  ]);
  const profileMap = new Map((profiles ?? []).map((profile) => [String(profile.id), profile as OrbitProfileSummary]));
  return rows.map((row) => {
    const postId = String(row.id);
    const postLikes = (likes ?? []).filter((like) => like.post_id === postId);
    return { ...row, id: postId, author: profileMap.get(String(row.poster_id)) ?? null, like_count: postLikes.length, comment_count: (comments ?? []).filter((comment) => comment.post_id === postId).length, liked: postLikes.some((like) => like.user_id === userId), share_count: (shares ?? []).filter((share) => share.post_id === postId).length } as OrbitPost;
  });
}

export async function loadOrbitFeed(supabase: SupabaseClient, userId: string, campus: string, cursor?: OrbitFeedCursor): Promise<OrbitPageResult> {
  let query = supabase.from("orbit_feed").select("id, created_at, content, school_tag, poster_name, poster_id, images, updated_at, edited_at, status, visibility, moderation_status").eq("school_tag", campus).eq("status", "active").eq("visibility", "campus").eq("moderation_status", "active").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(ORBIT_PAGE_SIZE);
  if (cursor) query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`);
  const { data, error } = await query;
  if (error) throw new Error("We couldn't load the Orbit feed.");
  const posts = await hydratePosts(supabase, (data ?? []) as Record<string, unknown>[], userId);
  const last = posts.at(-1);
  return { posts, nextCursor: posts.length === ORBIT_PAGE_SIZE && last ? { createdAt: last.created_at, id: last.id } : null };
}

// Fetches one post by id for the ?post=<id> deep link used by shared posts.
// RLS (orbit_read_same_campus / orbit_read_own_posts) scopes visibility, and
// the same active/moderation filters as the feed are applied server-side.
export async function loadOrbitPost(supabase: SupabaseClient, userId: string, postId: string): Promise<OrbitPost | null> {
  const { data, error } = await supabase
    .from("orbit_feed")
    .select("id, created_at, content, school_tag, poster_name, poster_id, images, updated_at, edited_at, status, visibility, moderation_status")
    .eq("id", postId)
    .eq("status", "active")
    .eq("visibility", "campus")
    .eq("moderation_status", "active")
    .maybeSingle();
  if (error || !data) return null;
  const [post] = await hydratePosts(supabase, [data as Record<string, unknown>], userId);
  return post ?? null;
}

export async function loadOrbitComments(supabase: SupabaseClient, postId: string, cursor?: OrbitFeedCursor): Promise<{ comments: OrbitComment[]; nextCursor: OrbitFeedCursor | null }> {
  let query = supabase.from("orbit_comments").select(`id, post_id, user_id, parent_comment_id, content, created_at, updated_at, deleted_at`).eq("post_id", postId).is("deleted_at", null).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(ORBIT_COMMENT_PAGE_SIZE);
  if (cursor) query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`);
  const { data, error } = await query;
  if (error) throw new Error("We couldn't load comments.");
  const rows = (data ?? []) as OrbitComment[];
  const profiles = rows.length ? (await supabase.from("profiles").select(PROFILE_FIELDS).in("id", rows.map((row) => row.user_id))).data ?? [] : [];
  const profileMap = new Map(profiles.map((profile) => [String(profile.id), profile as OrbitProfileSummary]));
  const comments = rows.map((comment) => ({ ...comment, author: profileMap.get(comment.user_id) ?? null }));
  const last = comments.at(-1);
  return { comments, nextCursor: comments.length === ORBIT_COMMENT_PAGE_SIZE && last ? { createdAt: last.created_at, id: last.id } : null };
}

export async function searchOrbitProfiles(supabase: SupabaseClient, query: string, campus: string): Promise<OrbitProfileSummary[]> {
  // The official-account filter is applied here, not in the query: profiles.is_official
  // only exists once sql/official-account-schema.sql has been applied, and filtering on
  // a missing column fails the whole request with 42703. Reading it as an optional
  // extra column keeps search working before and after the migration.
  const { data, error } = await supabase
    .from("profiles")
    .select(`${PROFILE_FIELDS}, is_official`)
    .eq("university", campus)
    .ilike("full_name", `%${query}%`)
    .limit(10);
  if (error) {
    // Missing column (42703): retry without it and treat everyone as not official.
    const fallback = await supabase
      .from("profiles")
      .select(PROFILE_FIELDS)
      .eq("university", campus)
      .ilike("full_name", `%${query}%`)
      .limit(10);
    if (fallback.error) throw new Error("Profile search is unavailable right now.");
    return (fallback.data ?? []) as OrbitProfileSummary[];
  }
  return ((data ?? []) as (OrbitProfileSummary & { is_official?: boolean | null })[])
    .filter((row) => row.is_official !== true);
}
