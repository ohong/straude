import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/service";
import { getRecapData } from "@/lib/utils/recap";
import { RecapCard } from "@/components/app/recap/RecapCard";
import type { Metadata } from "next";
import Link from "next/link";
import { recapOptions } from "./options";

type Props = {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ period?: string; bg?: string }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { username } = await params;
  const { period, bg } = recapOptions(await searchParams);
  const path = `/recap/${encodeURIComponent(username)}`;
  const query = new URLSearchParams({ period, bg: bg.id });
  const url = `${path}?${query}`;
  const images = [`${path}/opengraph-image?${query}`];
  const title = `@${username}'s Recap — Straude`;
  const description = `See @${username}'s coding agent usage recap on Straude`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function PublicRecapPage({ params, searchParams }: Props) {
  const { username } = await params;
  const { period, bg } = recapOptions(await searchParams);

  const supabase = await createClient();
  // Use the service client to read streak_freezes — the column-level grants
  // on public.users (see harden_users_public_columns) hide it from the
  // authenticated/anon roles, but the recap streak must use the same freeze
  // count as the profile page to stay consistent.
  const db = getServiceClient();
  const { data: profile } = await db
    .from("users")
    .select("id, username, is_public, streak_freezes")
    .eq("username", username)
    .single();

  if (!profile || !profile.is_public) {
    notFound();
  }

  const data = await getRecapData(
    supabase,
    profile.id,
    profile.username!,
    profile.is_public,
    period,
    profile.streak_freezes ?? 0
  );

  return (
    <main id="main-content" className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <RecapCard data={data} backgroundId={bg.id} publicPage />

      {/* CTA */}
      <div className="mt-8 text-center">
        <p className="text-sm text-muted">
          Track your coding agent usage
        </p>
        <Link
          href="/"
          className="mt-2 inline-block border border-border px-6 py-2 text-sm font-semibold hover:bg-subtle"
          style={{ borderRadius: 4 }}
        >
          Join Straude
        </Link>
      </div>
    </main>
  );
}

