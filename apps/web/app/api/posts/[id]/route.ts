import { NextResponse, type NextRequest } from "next/server";
import { after } from "@/lib/utils/after";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { isFirstPartyPublicStorageUrl } from "@/lib/storage";
import { mentionRecipients } from "@/lib/mention-recipients";
import { parseMentions } from "@/lib/utils/mentions";
import { sendNotificationEmail } from "@/lib/email/send-comment-email";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { PUBLIC_DAILY_USAGE_FIELDS } from "@/lib/data/public-daily-usage";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Start post + kudos queries in parallel (avoid waterfall)
  const postPromise = supabase
    .from("posts")
    .select(
      `
      *,
      user:users!posts_user_id_fkey(id, username, display_name, bio, avatar_url, country, region, link, github_username, is_public),
      daily_usage:daily_usage!posts_daily_usage_id_fkey(${PUBLIC_DAILY_USAGE_FIELDS}),
      kudos_count:kudos(count),
      comment_count:comments(count)
    `
    )
    .eq("id", id)
    .single();

  const kudosPromise = user
    ? supabase
        .from("kudos")
        .select("id")
        .eq("user_id", user.id)
        .eq("post_id", id)
        .maybeSingle()
    : Promise.resolve({ data: null });

  const kudosUsersPromise = supabase
    .from("kudos")
    .select("user:users!kudos_user_id_fkey(avatar_url, username)")
    .eq("post_id", id)
    .order("created_at", { ascending: false })
    .limit(3);

  const [{ data: post, error }, { data: kudos }, { data: recentKudos }] =
    await Promise.all([postPromise, kudosPromise, kudosUsersPromise]);

  if (error || !post) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }

  return NextResponse.json({
    ...post,
    kudos_count: post.kudos_count?.[0]?.count ?? 0,
    kudos_users: (recentKudos ?? []).map((k) => k.user),
    comment_count: post.comment_count?.[0]?.count ?? 0,
    has_kudosed: !!kudos,
  });
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();

  const updates: Record<string, unknown> = {};

  if (body.title !== undefined) {
    if (body.title !== null && (typeof body.title !== "string" || body.title.length > 100)) {
      return NextResponse.json(
        { error: "Title must be a string of at most 100 characters" },
        { status: 400 }
      );
    }
    updates.title = body.title;
    // Explicit edits claim the title even if it matches the generated text.
    updates.usage_generated_title = false;
  }
  if (body.description !== undefined) {
    if (body.description !== null && (typeof body.description !== "string" || body.description.length > 5000)) {
      return NextResponse.json(
        { error: "Description must be a string of at most 5000 characters" },
        { status: 400 }
      );
    }
    updates.description = body.description;
  }
  if (body.images !== undefined) {
    if (!Array.isArray(body.images) || body.images.length > 10) {
      return NextResponse.json(
        { error: "Images must be an array of at most 10 URLs" },
        { status: 400 }
      );
    }
    if (
      body.images.some(
        (image: unknown) =>
          typeof image !== "string"
          || !isFirstPartyPublicStorageUrl(image, "post-images"),
      )
    ) {
      return NextResponse.json(
        { error: "Images must use Straude-managed post storage URLs" },
        { status: 400 },
      );
    }
    updates.images = body.images;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }

  const serviceDb = getServiceClient();
  const save = () =>
    serviceDb.from("posts").update(updates).eq("id", id).eq("user_id", user.id);
  const isEnrichingRequest = Boolean(body.title || body.description);
  // Only the request that atomically transitions a bare post (title IS NULL AND
  // description IS NULL) can award the enrichment streak freeze.
  const firstEnrichment = isEnrichingRequest
    ? await save().is("title", null).is("description", null).select().maybeSingle()
    : null;
  const { data: post, error } = firstEnrichment?.data || firstEnrichment?.error
    ? firstEnrichment
    : await save().select().single();

  if (error || !post) {
    return NextResponse.json(
      { error: "Post not found or not yours" },
      { status: 404 }
    );
  }

  if (body.images !== undefined && Array.isArray(body.images) && body.images.length > 0) {
    try {
      await checkAndAwardAchievements(user.id, "photo");
    } catch (err) {
      console.error("[achievements] first-photo award failed:", err);
    }
  }

  // Defer non-blocking work after the response is sent
  after(async () => {
    // Award streak freeze only for the winning bare -> enriched transition
    if (firstEnrichment?.data) {
      const db = getServiceClient();
      const { error } = await db.rpc("increment_streak_freezes", { p_user_id: user.id, p_max: 7 });
      if (error) console.error("[posts] streak freeze failed", error);
    }

    // Mention notifications — only when description was actually changed
    if (body.description !== undefined && post.description) {
      const mentionedUsernames = parseMentions(post.description);
      if (mentionedUsernames.length > 0) {
        const db = getServiceClient();
        const candidates = await mentionRecipients(user.id, user.id, mentionedUsernames);

        if (candidates.length > 0) {
          // Atomically claim and insert post-mention notifications under an
          // advisory lock so concurrent PATCHes cannot create duplicate rows or
          // fire duplicate mention emails.
          const { data: claimedIds, error: claimError } = await db.rpc(
            "claim_post_mention_notifications",
            {
              p_post_id: id,
              p_actor_id: user.id,
              p_recipient_ids: candidates.map((u) => u.id),
            },
          );

          if (claimError) {
            console.error("[notifications] claim failed:", claimError.message);
            return;
          }

          const claimedSet = new Set<string>(
            Array.isArray(claimedIds) ? (claimedIds as string[]) : [],
          );
          const toNotify = candidates.filter((u) => claimedSet.has(u.id));

          // Fire mention emails
          if (toNotify.length > 0) {
            const { data: actor } = await db
              .from("users")
              .select("username")
              .eq("id", user.id)
              .single();
            const actorUsername = actor?.username ?? "Someone";

            await Promise.allSettled(
              toNotify.map(async (u) => {
                try {
                  const [profileRes, authRes] = await Promise.all([
                    db
                      .from("users")
                      .select("email_mention_notifications")
                      .eq("id", u.id)
                      .single(),
                    db.auth.admin.getUserById(u.id),
                  ]);

                  if (profileRes.error) {
                    console.error("[email] failed to load mention preferences:", profileRes.error.message);
                    return;
                  }

                  const email = authRes.data?.user?.email;
                  if (!profileRes.data?.email_mention_notifications || !email) return;

                  await sendNotificationEmail({
                    recipientUserId: u.id,
                    recipientEmail: email,
                    actorUsername,
                    type: "post_mention",
                    content: post.description!,
                    postId: id,
                    postTitle: (post.title as string) ?? null,
                    idempotencyKey: `mention-post/${id}/${u.id}`,
                  });
                } catch (err) {
                  console.error("[email] mention notification failed:", err);
                }
              })
            );
          }
        }
      }
    }
  });

  return NextResponse.json(post);
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { error } = await getServiceClient()
    .from("posts")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
