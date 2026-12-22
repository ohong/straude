import { ImageResponse } from "next/og";
import { type NextRequest } from "next/server";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { ShareCardImage } from "@/lib/utils/share-image";
import { DEFAULT_SHARE_THEME, type ShareThemeId } from "@/lib/share-themes";
import { loadFonts } from "@/lib/og-fonts";
import { loadSafeOgAvatar, loadSafeOgPostImage } from "@/lib/og-safe-image";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const supabase = await createClient();

  const themeParam = request.nextUrl.searchParams.get("theme");
  const themeId: ShareThemeId =
    themeParam === "light" || themeParam === "dark" || themeParam === "accent"
      ? themeParam
      : DEFAULT_SHARE_THEME;

  const { data: post, error } = await supabase
    .from("posts")
    .select(
      `
      id, user_id, title, description, images,
      user:users!posts_user_id_fkey(username, avatar_url, display_name, is_public),
      daily_usage:daily_usage!posts_daily_usage_id_fkey(cost_usd, input_tokens, output_tokens, models, is_verified)
    `
    )
    .eq("id", id)
    .single();

  if (error || !post) {
    return new Response("Post not found", { status: 404 });
  }

  const userRow = Array.isArray(post.user) ? post.user[0] : post.user;
  if (!userRow?.is_public && (await getAuthIdentity())?.id !== post.user_id) {
    return new Response("Post not found", { status: 404 });
  }
  const usageRow = Array.isArray(post.daily_usage)
    ? post.daily_usage[0]
    : post.daily_usage;

  const u = userRow as unknown as {
    username: string;
    avatar_url: string | null;
    display_name: string | null;
  };
  const usage = usageRow as unknown as {
    cost_usd: number;
    input_tokens: number;
    output_tokens: number;
    models: string[];
    is_verified: boolean;
  } | null;
  const firstImage = Array.isArray(post.images) ? post.images[0] : null;

  try {
    // The loaders apply the storage allowlist and drop formats satori can't
    // decode (webp/avif), which otherwise throw mid-render and 500 the route.
    const [fonts, heroImage, safeAvatarUrl] = await Promise.all([
      loadFonts(),
      loadSafeOgPostImage(firstImage),
      loadSafeOgAvatar(u?.avatar_url),
    ]);
    const safeImages = heroImage ? [heroImage] : [];

    const response = new ImageResponse(
      <ShareCardImage
        post={{
          title: post.title,
          description: post.description,
          images: safeImages,
          username: u?.username ?? "anonymous",
          avatar_url: safeAvatarUrl,
          cost_usd: usage?.cost_usd ?? null,
          input_tokens: usage?.input_tokens ?? 0,
          output_tokens: usage?.output_tokens ?? 0,
          models: usage?.models ?? [],
          is_verified: usage?.is_verified ?? false,
        }}
        themeId={themeId}
      />,
      { width: 1200, height: 630, fonts }
    );

    response.headers.set(
      "Content-Disposition",
      `attachment; filename="straude-${id.slice(0, 8)}.png"`
    );

    if (!userRow?.is_public) response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (err) {
    console.error("Share image generation failed:", err);
    return new Response("Image generation failed", { status: 500 });
  }
}
