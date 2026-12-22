import { getServiceClient } from "@/lib/supabase/service";

export async function mentionRecipients(ownerId: string, actorId: string, usernames: string[]) {
  const db = getServiceClient();
  const [owner, users] = await Promise.all([
    db.from("users").select("is_public").eq("id", ownerId).single(),
    db.from("users").select("id").in("username", usernames),
  ]);
  if (owner.error || users.error || !owner.data || !users.data) {
    console.error("[mentions] audience lookup failed", owner.error ?? users.error);
    return [];
  }

  const candidates = users.data.filter((u) => u.id !== actorId && u.id !== ownerId);
  if (owner.data.is_public || !candidates.length) return candidates;

  const { data, error } = await db.from("follows")
    .select("follower_id")
    .eq("following_id", ownerId)
    .in("follower_id", candidates.map((u) => u.id));
  if (error) {
    console.error("[mentions] follower lookup failed", error);
    return [];
  }
  const followers = new Set(data.map((row) => row.follower_id));
  return candidates.filter((u) => followers.has(u.id));
}
