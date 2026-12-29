import { NextResponse, type NextRequest } from "next/server";
import { after } from "@/lib/utils/after";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import {
  buildSignedMessageAttachmentBatches,
  buildSignedMessageAttachments,
} from "@/lib/message-attachments";
import {
  isStoragePathOwnedByUser,
  normalizeMessageAttachmentInput,
} from "@/lib/storage";
import { sendDirectMessageEmail } from "@/lib/email/send-direct-message-email";
import { rateLimit } from "@/lib/rate-limit";
import { extractIdempotencyKey } from "@/lib/api/idempotency";
import type { MessageAttachmentInput } from "@/types";
import { buildPairFilter, resolveConversationUser, USERNAME_RE, USER_ID_RE, type ConversationUser } from "@/lib/message-conversation";

const MAX_MESSAGE_LENGTH = 1000;

async function fireDirectMessageNotificationEmail(opts: {
  recipientUserId: string;
  actorUsername: string;
  conversationKey: string;
  content: string;
  idempotencyKey: string;
}) {
  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
      console.error("[email] Supabase service env missing; skipping direct message email");
      return;
    }

    const db = getServiceClient();
    const [profileRes, authRes] = await Promise.all([
      db
        .from("users")
        .select("email_dm_notifications")
        .eq("id", opts.recipientUserId)
        .single(),
      db.auth.admin.getUserById(opts.recipientUserId),
    ]);

    if (profileRes.error) {
      console.error("[email] failed to load DM notification preferences:", profileRes.error.message);
      return;
    }
    if (!(profileRes.data as Record<string, unknown>)?.email_dm_notifications) {
      return;
    }

    if (authRes.error) {
      console.error("[email] failed to load DM recipient auth record:", authRes.error.message);
      return;
    }

    const email = authRes.data?.user?.email;
    if (!email) return;

    await sendDirectMessageEmail({
      recipientUserId: opts.recipientUserId,
      recipientEmail: email,
      actorUsername: opts.actorUsername,
      conversationKey: opts.conversationKey,
      content: opts.content,
      idempotencyKey: opts.idempotencyKey,
    });
  } catch (err) {
    console.error("[email] direct message notification failed:", err);
  }
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const username = request.nextUrl.searchParams.get("with")?.trim() ?? "";
  const limit = Math.min(
    Math.max(Number(request.nextUrl.searchParams.get("limit")) || 50, 1),
    200
  );
  const before = request.nextUrl.searchParams.get("before")?.trim() ?? "";

  if (!USERNAME_RE.test(username) && !USER_ID_RE.test(username)) {
    return NextResponse.json({ error: "Invalid recipient" }, { status: 400 });
  }

  const counterpart = await resolveConversationUser(user.id, username);
  if (!counterpart) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  if (counterpart.id === user.id) {
    return NextResponse.json({ error: "Cannot message yourself" }, { status: 400 });
  }

  const db = getServiceClient();
  const [selfRes, messagesRes] = await Promise.all([
    db
      .from("users")
      .select("id, username, avatar_url, display_name")
      .eq("id", user.id)
      .single(),
    (() => {
      let q = db
        .from("direct_messages")
        .select("id, sender_id, recipient_id, content, attachments, read_at, created_at")
        .or(buildPairFilter(user.id, counterpart.id));
      if (before) q = q.lt("created_at", before);
      return q.order("created_at", { ascending: false }).limit(limit + 1);
    })(),
  ]);

  if (selfRes.error || messagesRes.error) {
    return NextResponse.json(
      { error: selfRes.error?.message ?? messagesRes.error?.message },
      { status: 500 }
    );
  }

  const selfProfile = selfRes.data as ConversationUser;
  const rawMessages = [...(messagesRes.data ?? [])].slice(0, limit).reverse();
  const signedAttachmentGroups = await buildSignedMessageAttachmentBatches(
    rawMessages.map((message) => ({
      rawAttachments: message.attachments,
      expectedOwnerId: message.sender_id,
    })),
  );
  const messages = rawMessages.map((message, index) => ({
    ...message,
    attachments: signedAttachmentGroups[index] ?? [],
    sender: message.sender_id === user.id ? selfProfile : counterpart,
    recipient: message.sender_id === user.id ? counterpart : selfProfile,
  }));

  const hasMore = (messagesRes.data?.length ?? 0) > limit;

  return NextResponse.json({
    counterpart,
    current_user_id: user.id,
    messages,
    has_more: hasMore,
  });
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const limited = await rateLimit("social", user.id, { limit: 30 });
  if (limited) return limited;

  const body = await request.json();
  const idempotencyKey = extractIdempotencyKey(request, body);
  const { recipientUsername, content, attachments: rawAttachments } = body;
  const normalizedUsername =
    typeof recipientUsername === "string" ? recipientUsername.trim() : "";
  const normalizedContent =
    typeof content === "string" ? content.trim() : "";
  if (
    rawAttachments !== undefined
    && (!Array.isArray(rawAttachments) || rawAttachments.length > 10)
  ) {
    return NextResponse.json(
      { error: "Attachments must be an array of at most 10 files" },
      { status: 400 },
    );
  }

  const attachments = Array.isArray(rawAttachments)
    ? rawAttachments
        .map(normalizeMessageAttachmentInput)
        .filter((attachment): attachment is MessageAttachmentInput => attachment !== null)
    : [];

  if (Array.isArray(rawAttachments) && attachments.length !== rawAttachments.length) {
    return NextResponse.json(
      { error: "Attachments must use Straude-managed DM storage uploads" },
      { status: 400 },
    );
  }

  if (attachments.some((attachment) => !isStoragePathOwnedByUser(attachment.path, user.id))) {
    return NextResponse.json(
      { error: "Attachments must belong to the sending user" },
      { status: 400 },
    );
  }

  if (!USERNAME_RE.test(normalizedUsername) && !USER_ID_RE.test(normalizedUsername)) {
    return NextResponse.json({ error: "Invalid recipient" }, { status: 400 });
  }
  if (normalizedContent.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: `Message must be at most ${MAX_MESSAGE_LENGTH} characters` },
      { status: 400 }
    );
  }
  if (!normalizedContent && attachments.length === 0) {
    return NextResponse.json(
      { error: "Message must have text or an attachment" },
      { status: 400 }
    );
  }

  const counterpart = await resolveConversationUser(user.id, normalizedUsername);
  if (!counterpart) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  if (counterpart.id === user.id) {
    return NextResponse.json({ error: "Cannot message yourself" }, { status: 400 });
  }

  const db = getServiceClient();
  const messageColumns = "id, sender_id, recipient_id, content, attachments, read_at, created_at";
  const [senderRes, messageRes] = await Promise.all([
    supabase
      .from("users")
      .select("id, username, avatar_url, display_name")
      .eq("id", user.id)
      .single(),
    db
      .from("direct_messages")
      .insert({
        sender_id: user.id,
        recipient_id: counterpart.id,
        content: normalizedContent || null,
        attachments,
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      })
      .select(messageColumns)
      .single(),
  ]);

  if (senderRes.error) {
    return NextResponse.json({ error: senderRes.error.message }, { status: 500 });
  }

  if (messageRes.error) {
    if (messageRes.error.code === "23505" && idempotencyKey) {
      const { data: existing } = await db
        .from("direct_messages")
        .select(messageColumns)
        .eq("sender_id", user.id)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (existing) {
        const sender = senderRes.data as ConversationUser;
        const signedAttachments = await buildSignedMessageAttachments(
          existing.attachments,
          user.id,
        );
        return NextResponse.json(
          {
            ...existing,
            attachments: signedAttachments,
            sender,
            recipient: counterpart,
          },
          { status: 200 },
        );
      }
    }
    return NextResponse.json({ error: messageRes.error.message }, { status: 500 });
  }

  const sender = senderRes.data as ConversationUser;
  const signedAttachments = await buildSignedMessageAttachments(
    messageRes.data.attachments,
    user.id,
  );
  const message = {
    ...messageRes.data,
    attachments: signedAttachments,
    sender,
    recipient: counterpart,
  };

  after(async () => {
    const emailContent = normalizedContent
      || (attachments.some((a: { type: string }) => a.type.startsWith("image/"))
        ? "[Sent an image]"
        : `[Sent a file: ${attachments[0]?.name ?? "attachment"}]`);
    await fireDirectMessageNotificationEmail({
      recipientUserId: counterpart.id,
      actorUsername: sender.username ?? "Someone",
      conversationKey: sender.username ?? sender.id,
      content: emailContent,
      idempotencyKey: `dm-notif/${message.id}`,
    });
  });

  return NextResponse.json(message, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { with: username } = await request.json();
  const normalizedUsername = typeof username === "string" ? username.trim() : "";

  if (!USERNAME_RE.test(normalizedUsername) && !USER_ID_RE.test(normalizedUsername)) {
    return NextResponse.json({ error: "Invalid recipient" }, { status: 400 });
  }

  const counterpart = await resolveConversationUser(user.id, normalizedUsername);
  if (!counterpart) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }
  if (counterpart.id === user.id) {
    return NextResponse.json({ error: "Cannot message yourself" }, { status: 400 });
  }

  const now = new Date().toISOString();
  const [messagesRes, notificationsRes] = await Promise.all([
    supabase
      .from("direct_messages")
      .update({ read_at: now })
      .eq("recipient_id", user.id)
      .eq("sender_id", counterpart.id)
      .is("read_at", null),
    supabase
      .from("notifications")
      .update({ read: true })
      .eq("user_id", user.id)
      .eq("actor_id", counterpart.id)
      .eq("type", "message")
      .eq("read", false),
  ]);

  if (messagesRes.error || notificationsRes.error) {
    return NextResponse.json(
      { error: messagesRes.error?.message ?? notificationsRes.error?.message },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
