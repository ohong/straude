import { getServiceClient } from "@/lib/supabase/service";

// For authenticated community readers only. Keep attribution in the admin inbox.
export async function loadCommunityPrompts(limit: number, offset = 0) {
  const { data, error } = await getServiceClient()
    .from("prompt_submissions")
    .select(
      "id,prompt,is_anonymous,status,created_at,user:users!prompt_submissions_user_id_fkey(username)"
    )
    .eq("is_public", true)
    .eq("is_hidden", false)
    .not("status", "in", "(shipped,rejected)")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) return { data: null, error };
  return {
    data: data.map((row) => row.is_anonymous ? { ...row, user: null } : row),
    error: null,
  };
}
