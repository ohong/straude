import { NextResponse, type NextRequest } from "next/server";
import { after } from "@/lib/utils/after";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { mentionRecipients } from "@/lib/mention-recipients";
import { parseMentions } from "@/lib/utils/mentions";
import { sendNotificationEmail } from "@/lib/email/send-comment-email";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { loadPostComments } from "@/lib/comments";
import { rateLimit } from "@/lib/rate-limit";
import { extractIdempotencyKey } from "@/lib/api/idempotency";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Look up a user's email preference and send a notification email.
 * Never throws.
 */
async function fireNotificationEmail(opts: {
  recipientUserId: string;
  actorUsername: string;
  type: "comment" | "mention";
  content: string;
  postId: string;
  idempotencyKey: string;
}): Promise<void> {
  const prefField =
    opts.type === "mention"
      ? "email_mention_notifications"
      : "email_notifications";

  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
      console.error("[email] Supabase service env missing; skipping notification email");
      return;
    }

    const db = getServiceClient();
    const [profileRes, authRes, postRes] = await Promise.all([
      db
        .from("users")
        .select(prefField)
        .eq("id", opts.recipientUserId)
        .single(),
      db.auth.admin.getUserById(opts.recipientUserId),
      db.from("posts").select("title").eq("id", opts.postId).single(),
    ]);

    if (profileRes.error) {
      console.error("[email] failed to load notification preferences:", profileRes.error.message);
      return;
    }
    if (!(profileRes.data as Record<string, unknown>)?.[prefField]) return;

    if (authRes.error) {
      console.error("[email] failed to load recipient auth record:", authRes.error.message);
      return;
    }

    const email = authRes.data?.user?.email;
    if (!email) return;

    await sendNotificationEmail({
      recipientUserId: opts.recipientUserId,
      recipientEmail: email,
      actorUsername: opts.actorUsername,
      type: opts.type,
      content: opts.content,
      postId: opts.postId,
      postTitle: (postRes.data?.title as string) ?? null,
      idempotencyKey: opts.idempotencyKey,
    });
  } catch (err) {
    console.error("[email] notification failed:", err);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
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
  const content = typeof body.content === "string" ? body.content.trim() : "";
  const parentCommentId =
    typeof body.parent_comment_id === "string" ? body.parent_comment_id : null;

  if (!content || content.length > 500) {
    return NextResponse.json(
      { error: "Content is required and must be at most 500 characters" },
      { status: 400 }
    );
  }

  const { data: post, error: postError } = await supabase
    .from("posts")
    .select("id, user_id")
    .eq("id", id)
    .maybeSingle();

  if (postError) {
    return NextResponse.json({ error: postError.message }, { status: 500 });
  }

  if (!post) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }

  if (parentCommentId) {
    const { data: parentComment, error: parentCommentError } = await supabase
      .from("comments")
      .select("id, post_id")
      .eq("id", parentCommentId)
      .single();

    if (parentCommentError || !parentComment || parentComment.post_id !== id) {
      return NextResponse.json(
        { error: "Parent comment not found" },
        { status: 404 }
      );
    }
  }

  const db = getServiceClient();
  const commentSelect = "*, user:users!comments_user_id_fkey(id, username, display_name, bio, avatar_url, is_public)";
  const { data: comment, error } = await db
    .from("comments")
    .insert({
      user_id: user.id,
      post_id: id,
      content,
      parent_comment_id: parentCommentId,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
    })
    .select(commentSelect)
    .single();

  if (error) {
    if (error.code === "23505" && idempotencyKey) {
      const { data: existing } = await db
        .from("comments")
        .select(commentSelect)
        .eq("user_id", user.id)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (existing) {
        return NextResponse.json(
          {
            ...existing,
            parent_comment_id: existing.parent_comment_id ?? null,
            reaction_count: 0,
            has_reacted: false,
            reply_count: 0,
          },
          { status: 200 },
        );
      }
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Defer notifications and achievements after the response is sent
  after(async () => {
    // Insert comment notification (skip self-comment)
    if (post && post.user_id !== user.id) {
      const { error } = await db.from("notifications").insert({
        user_id: post.user_id,
        actor_id: user.id,
        type: "comment",
        post_id: id,
        comment_id: comment.id,
      });
      if (error) console.error("[notifications] insert failed", error);

      const commenterUsername =
        (comment.user as Record<string, unknown>)?.username as string ??
        "Someone";

      await fireNotificationEmail({
        recipientUserId: post.user_id,
        actorUsername: commenterUsername,
        type: "comment",
        content,
        postId: id,
        idempotencyKey: `comment-notif/${comment.id}`,
      });
    }

    // Mention notifications (de-dup: skip self and post owner)
    const mentionedUsernames = parseMentions(content);
    if (mentionedUsernames.length > 0) {
      const toNotify = await mentionRecipients(post.user_id, user.id, mentionedUsernames);

      const mentionNotifs = toNotify.map((u) => ({
        user_id: u.id,
        actor_id: user.id,
        type: "mention" as const,
        post_id: id,
        comment_id: comment.id,
      }));

      if (mentionNotifs.length > 0) {
        const { error } = await db.from("notifications").insert(mentionNotifs);
        if (error) {
          console.error("[mentions] insert failed", error);
        } else {
          // Fire mention emails (one per mentioned user)
          const actorUsername =
            (comment.user as Record<string, unknown>)?.username as string ??
            "Someone";

          await Promise.allSettled(
            toNotify.map((u) =>
              fireNotificationEmail({
                recipientUserId: u.id,
                actorUsername,
                type: "mention",
                content,
                postId: id,
                idempotencyKey: `mention-notif/${comment.id}/${u.id}`,
              })
            )
          );
        }
      }
    }

    // Award comment achievements
    await checkAndAwardAchievements(user.id, "comment").catch((err) => console.error("[achievements] award failed", err));
    if (post && post.user_id !== user.id) {
      await checkAndAwardAchievements(post.user_id, "comment").catch((err) => console.error("[achievements] award failed", err));
    }
  });

  return NextResponse.json(
    {
      ...comment,
      parent_comment_id: comment.parent_comment_id ?? null,
      reaction_count: 0,
      has_reacted: false,
      reply_count: 0,
    },
    { status: 201 }
  );
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { searchParams } = request.nextUrl;
  const cursor = searchParams.get("cursor");
  const limit = Math.min(Number(searchParams.get("limit") ?? 100), 200);
  const { comments, nextCursor, error } = await loadPostComments({
    supabase,
    postId: id,
    viewerId: user?.id ?? null,
    limit,
    cursor,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ comments, next_cursor: nextCursor });
}
