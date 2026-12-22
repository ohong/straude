import { NextResponse, type NextRequest } from "next/server";
import { after } from "@/lib/utils/after";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { checkAndAwardAchievements } from "@/lib/achievements";
import { rateLimit } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, context: RouteContext) {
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

  const db = getServiceClient();
  const { error } = await db.from("kudos").insert({
    user_id: user.id,
    post_id: id,
  });

  if (error && error.code !== "23505") {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Fetch post owner for notifications and achievements (deferred after response)
  if (!error) {
    after(async () => {
      // Insert kudos notification (skip self-kudos)
      if (post && post.user_id !== user.id) {
        const { error } = await db.from("notifications").insert({
          user_id: post.user_id,
          actor_id: user.id,
          type: "kudos",
          post_id: id,
        });
        if (error) console.error("[notifications] insert failed", error);
      }

      // Award social achievements (only on INSERT not DELETE)
      await checkAndAwardAchievements(user.id, "kudos").catch((err) => console.error("[achievements] award failed", err));
      if (post && post.user_id !== user.id) {
        await checkAndAwardAchievements(post.user_id, "kudos").catch((err) => console.error("[achievements] award failed", err));
      }
    });
  }

  const { count } = await supabase
    .from("kudos")
    .select("*", { count: "exact", head: true })
    .eq("post_id", id);

  return NextResponse.json({ kudosed: true, count: count ?? 0 });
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
    .from("kudos")
    .delete()
    .eq("user_id", user.id)
    .eq("post_id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { count } = await supabase
    .from("kudos")
    .select("*", { count: "exact", head: true })
    .eq("post_id", id);

  return NextResponse.json({ kudosed: false, count: count ?? 0 });
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();

  const { searchParams } = request.nextUrl;
  const cursor = searchParams.get("cursor");
  const limit = Math.min(Number(searchParams.get("limit") ?? 20), 50);

  let query = supabase
    .from("kudos")
    .select("*, user:users!kudos_user_id_fkey(id, username, display_name, bio, avatar_url, is_public)")
    .eq("post_id", id)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (cursor) {
    query = query.lt("created_at", cursor);
  }

  const { data: kudos, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const users = (kudos ?? []).map((k) => k.user);
  const next_cursor =
    (kudos ?? []).length === limit
      ? kudos![kudos!.length - 1]?.created_at
      : undefined;

  return NextResponse.json({ users, next_cursor });
}
