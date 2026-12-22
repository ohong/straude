import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/supabase/auth";
import { getServiceClient } from "@/lib/supabase/service";
import { buildSignedMessageAttachmentBatches } from "@/lib/message-attachments";
import { MessagesInbox } from "@/components/app/messages/MessagesInbox";
import type { DirectMessageThread } from "@/types";
import { buildPairFilter, resolveConversationUser, USERNAME_RE, USER_ID_RE, type ConversationUser } from "@/lib/message-conversation";

export const metadata: Metadata = { title: "Messages" };

async function preloadConversation(viewerId: string, username: string) {
  if (!USERNAME_RE.test(username) && !USER_ID_RE.test(username)) return null;

  const counterpart = await resolveConversationUser(viewerId, username);
  if (!counterpart || counterpart.id === viewerId) return null;

  const db = getServiceClient();
  const [selfRes, messagesRes] = await Promise.all([
    db
      .from("users")
      .select("id, username, avatar_url, display_name")
      .eq("id", viewerId)
      .single(),
    db
      .from("direct_messages")
      .select("id, sender_id, recipient_id, content, attachments, read_at, created_at")
      .or(buildPairFilter(viewerId, counterpart.id))
      .order("created_at", { ascending: false })
      .limit(51),
  ]);

  if (selfRes.error || messagesRes.error) return null;

  const selfProfile = selfRes.data as ConversationUser;
  const rawMessages = [...(messagesRes.data ?? [])].slice(0, 50).reverse();
  const signedAttachmentGroups = await buildSignedMessageAttachmentBatches(
    rawMessages.map((message) => ({
      rawAttachments: message.attachments,
      expectedOwnerId: message.sender_id,
    })),
  );
  const messages = rawMessages.map((message, index) => ({
    ...message,
    attachments: signedAttachmentGroups[index] ?? [],
    sender: message.sender_id === viewerId ? selfProfile : counterpart,
    recipient: message.sender_id === viewerId ? counterpart : selfProfile,
  }));

  return {
    counterpart,
    current_user_id: viewerId,
    messages,
    has_more: (messagesRes.data?.length ?? 0) > 50,
  };
}

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ with?: string }>;
}) {
  const [{ with: withUsername }, supabase, { identity }] = await Promise.all([
    searchParams,
    createClient(),
    getAuthContext(),
  ]);

  if (!identity) {
    redirect("/login");
  }

  const threadsPromise = Promise.all([
    supabase.rpc("get_direct_message_threads", { p_limit: 50 }),
    supabase
      .from("direct_messages")
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", identity.id)
      .is("read_at", null),
  ]);

  const explicitUsername = withUsername?.trim() || null;
  const explicitConversationPromise = explicitUsername
    ? preloadConversation(identity.id, explicitUsername)
    : Promise.resolve(null);
  const [threadsResults, explicitConversation] = await Promise.all([
    threadsPromise,
    explicitConversationPromise,
  ]);

  const [threadsRes, unreadRes] = threadsResults;
  const initialThreads = {
    threads: (threadsRes.data ?? []) as DirectMessageThread[],
    unread_count: unreadRes.count ?? 0,
  };

  return (
    <MessagesInbox
      initialUsername={explicitUsername}
      initialThreads={threadsRes.error || unreadRes.error ? undefined : initialThreads}
      initialConversation={explicitConversation}
    />
  );
}
