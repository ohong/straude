import { getServiceClient } from "@/lib/supabase/service";

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
export const USER_ID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export interface ConversationUser {
  id: string;
  username: string | null;
  avatar_url: string | null;
  display_name: string | null;
  is_public?: boolean;
}

export function buildPairFilter(a: string, b: string) {
  return `and(sender_id.eq.${a},recipient_id.eq.${b}),and(sender_id.eq.${b},recipient_id.eq.${a})`;
}

export async function resolveConversationUser(viewerId: string, username: string) {
  const db = getServiceClient();
  const byId = USER_ID_RE.test(username);
  const { data: counterpart, error } = await db
    .from("users")
    .select("id, username, avatar_url, display_name, is_public")
    .eq(byId ? "id" : "username", username)
    .maybeSingle();

  if (error || !counterpart) {
    return null;
  }

  if (counterpart.id === viewerId) {
    return counterpart as ConversationUser;
  }

  if (!byId && counterpart.is_public) {
    return counterpart as ConversationUser;
  }

  const { data: existingThread } = await db
    .from("direct_messages")
    .select("id")
    .or(buildPairFilter(viewerId, counterpart.id))
    .limit(1)
    .maybeSingle();

  return existingThread ? (counterpart as ConversationUser) : null;
}
