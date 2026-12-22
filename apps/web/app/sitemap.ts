import type { MetadataRoute } from "next";
import { getServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const db = getServiceClient();
  const users: { id: string; username: string; updated_at: string }[] = [];
  while (true) {
    const query = db.from("users")
      .select("id, username, updated_at")
      .eq("is_public", true)
      .eq("onboarding_completed", true)
      .not("username", "is", null)
      .order("id")
      .limit(1_000);
    const last = users.at(-1);
    const { data, error } = await (last ? query.gt("id", last.id) : query);
    if (error) throw new Error("Unable to load sitemap profiles: " + error.message);
    if (!data.length) break;
    users.push(...data);
  }

  const staticPages: MetadataRoute.Sitemap = [
    { url: "https://straude.com", lastModified: new Date(), changeFrequency: "weekly", priority: 1 },
    { url: "https://straude.com/feed", lastModified: new Date(), changeFrequency: "hourly", priority: 0.9 },
    { url: "https://straude.com/leaderboard", lastModified: new Date(), changeFrequency: "hourly", priority: 0.8 },
    { url: "https://straude.com/open", lastModified: new Date(), changeFrequency: "daily", priority: 0.8 },
    { url: "https://straude.com/cli", lastModified: new Date(), changeFrequency: "monthly", priority: 0.6 },
    { url: "https://straude.com/about", lastModified: new Date(), changeFrequency: "monthly", priority: 0.6 },
    { url: "https://straude.com/contact", lastModified: new Date(), changeFrequency: "monthly", priority: 0.5 },
    { url: "https://straude.com/teams", lastModified: new Date(), changeFrequency: "monthly", priority: 0.6 },
    { url: "https://straude.com/privacy", lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
    { url: "https://straude.com/terms", lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
  ];

  const userPages: MetadataRoute.Sitemap = users.map((u) => ({
    url: `https://straude.com/u/${u.username}`,
    lastModified: new Date(u.updated_at),
    changeFrequency: "weekly" as const,
    priority: 0.5,
  }));

  return [...staticPages, ...userPages];
}
