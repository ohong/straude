import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { loadPersonalWeeklyReview } from "@/lib/utils/personal-review";
import { redirect } from "next/navigation";
import { getAuthIdentity } from "@/lib/supabase/auth";
import { getServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { getRecapData } from "@/lib/utils/recap";
import { RecapPage } from "@/components/app/recap/RecapPage";
import { WeeklyReview } from "@/components/app/recap/WeeklyReview";

export const metadata: Metadata = {
  title: "Personal recap",
  description: "Review your personal weekly usage and create a weekly or monthly share card.",
  robots: { index: false },
};

async function ReviewContent({ userId }: { userId: string }) {
  let review: Awaited<ReturnType<typeof loadPersonalWeeklyReview>> = null;
  try {
    review = await loadPersonalWeeklyReview(getServiceClient(), userId, { compare: true });
  } catch (error) {
    console.error("[recap] Failed to load weekly review:", error);
  }
  return <WeeklyReview review={review} />;
}

async function ShareCard({ userId }: { userId: string }) {
  let initialData: Awaited<ReturnType<typeof getRecapData>> | null = null;
  let initialError: string | null = null;
  try {
    const { data: profile, error } = await getServiceClient()
      .from("users")
      .select("username, is_public, streak_freezes")
      .eq("id", userId)
      .maybeSingle();

    if (error) throw error;
    if (!profile) {
      initialError = "Profile not found";
    } else {
      initialData = await getRecapData(
        await createClient(),
        userId,
        profile.username ?? "Your account",
        Boolean(profile.username && profile.is_public),
        "week",
        profile.streak_freezes ?? 0,
        true,
      );
    }
  } catch (error) {
    console.error("[recap] Failed to load share card:", error);
    initialError = "Unable to load recap statistics.";
  }
  return <RecapPage initialData={initialData} initialError={initialError} />;
}

export default async function RecapRoutePage() {
  const identity = await getAuthIdentity();

  if (!identity) redirect("/login");

  return (
    <>
      <header className="sticky top-0 z-10 flex h-16 shrink-0 items-center gap-3 border-b border-border bg-background px-[var(--app-page-padding-x)]">
        <h1 className="text-balance text-lg font-medium">Personal recap</h1>
        <Link href="/workspaces" className="ml-auto rounded-sm text-sm font-semibold text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent">
          Private workspaces
        </Link>
      </header>

      <div className="mx-auto w-full max-w-5xl space-y-8 px-[var(--app-page-padding-x)] py-6">
        <section aria-labelledby="weekly-review" className="@container">
          <h2 id="weekly-review" tabIndex={-1} className="scroll-mt-20 rounded-sm text-balance text-xl font-semibold focus-visible:ring-2 focus-visible:ring-accent">
            Weekly review
          </h2>
          <Suspense fallback={<p role="status" className="mt-3 text-pretty text-sm text-muted">Loading weekly review…</p>}>
            <ReviewContent userId={identity.id} />
          </Suspense>
        </section>

        <section aria-labelledby="share-card" className="space-y-4 border-t border-border pt-6">
          <h2 id="share-card" className="text-balance text-xl font-semibold">Share card</h2>
          <Suspense fallback={<p role="status" className="text-pretty text-sm text-muted">Loading share card…</p>}>
            <ShareCard userId={identity.id} />
          </Suspense>
        </section>
      </div>
    </>
  );
}
