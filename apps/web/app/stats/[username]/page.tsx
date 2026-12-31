import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getServiceClient } from "@/lib/supabase/service";
import type { Metadata } from "next";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const title = `@${username}'s Stats — Straude`;
  const description = `See @${username}'s coding agent stats on Straude.`;
  const pageUrl = `/stats/${username}`;

  return {
    title,
    description,
    alternates: {
      canonical: pageUrl,
    },
    openGraph: {
      title,
      description,
      url: pageUrl,
      type: "profile",
    },
    twitter: {
      title,
      description,
      card: "summary_large_image",
    },
  };
}

export default async function StatsPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const supabase = getServiceClient();
  const { data: profile } = await supabase
    .from("users")
    .select("username, display_name, is_public")
    .eq("username", username)
    .single();

  if (!profile?.username || !profile.is_public) {
    notFound();
  }

  const imageUrl = `/api/stats/${profile.username}/image`;

  return (
    <main id="main-content" className="flex min-h-screen flex-col items-center justify-center bg-stats-background px-4 py-10">
      <div className="w-full max-w-5xl">
        <div className="mb-6 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-stats-label">
            Straude Stats
          </p>
          <h1
            className="mt-3 text-3xl font-semibold text-stats-heading sm:text-4xl"
            style={{ letterSpacing: "-0.04em" }}
          >
            {profile.display_name?.trim() || `@${profile.username}`}
          </h1>
          <p className="mt-2 text-sm text-stats-body sm:text-base">
            52 weeks of coding agent usage. Tracked, visualized, shareable.
          </p>
        </div>

        <div className="overflow-hidden rounded-stats-card border border-stats-border bg-white/70 shadow-stats-card">
          <Image
            src={imageUrl}
            alt={`@${profile.username}'s stats card`}
            width={1200}
            height={630}
            className="h-auto w-full"
            priority
            unoptimized
          />
        </div>

        <div className="mt-6 flex flex-col items-center gap-3 text-center">
          <p className="max-w-2xl text-sm text-stats-body">
            Track your coding agent usage, publish your best sessions, and build
            a streak people can actually see.
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-full bg-accent px-6 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            Join Straude
          </Link>
        </div>
      </div>
    </main>
  );
}
