import { redirect } from "next/navigation";
import Link from "next/link";
import { getServiceClient } from "@/lib/supabase/service";
import { Avatar } from "@/components/ui/Avatar";
import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import { HalftoneCanvas } from "@/components/landing/HalftoneCanvas";
import { RefCookie } from "./ref-cookie";
import { Flame } from "lucide-react";
import type { Metadata } from "next";
import { loadReferralSpend } from "./spend";
import { formatCurrency } from "@/lib/utils/format";

export const revalidate = 0;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const supabase = getServiceClient();

  const { data: referrer } = await supabase
    .from("users")
    .select("id, is_public, timezone")
    .eq("username", username)
    .single();

  if (!referrer || !referrer.is_public) {
    return { title: "Join Straude" };
  }

  const { totalSpend } = await loadReferralSpend(referrer.id, referrer.timezone);

  const description =
    totalSpend > 0
      ? `@${username} has spent $${formatCurrency(totalSpend)} on AI coding. Think you can keep up?`
      : `@${username} just joined Straude. Race them to the top.`;

  return {
    alternates: { canonical: `/join/${encodeURIComponent(username)}` },
    title: `Join @${username} on Straude`,
    description,
    openGraph: {
      title: `Join @${username} on Straude`,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title: `Join @${username} on Straude`,
      description,
    },
  };
}

export default async function JoinPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const supabase = getServiceClient();

  const { data: referrer } = await supabase
    .from("users")
    .select("id, username, display_name, avatar_url, is_public, timezone")
    .eq("username", username)
    .single();

  if (!referrer || !referrer.is_public) {
    redirect("/signup");
  }

  // Fetch stats in parallel
  const [{ monthName, monthlySpend, weeklySpend, totalSpend }, streakResult] =
    await Promise.all([
      loadReferralSpend(referrer.id, referrer.timezone),
      supabase.rpc("calculate_user_streak", {
        p_user_id: referrer.id,
        p_freeze_days: 0,
      }),
    ]);

  const streak = (streakResult?.data as number) ?? 0;

  // Choose competitive headline
  let headline: string;
  let subline: string;

  if (totalSpend > 0) {
    headline = `@${username} has spent $${formatCurrency(totalSpend)} on AI coding.`;
    subline = "Think you can keep up?";
  } else if (streak > 0) {
    headline = `@${username} has a ${streak}-day streak going.`;
    subline = "Start yours.";
  } else {
    headline = `@${username} just joined Straude.`;
    subline = "Race them to the top.";
  }

  return (
    <div className="flex min-h-screen flex-col bg-landing-backdrop text-invite-text">
      <RefCookie username={username} />
      <HalftoneCanvas />
      <div className="relative z-10 flex min-h-screen flex-col">
        <Navbar />

        <main id="main-content" className="flex flex-1 flex-col items-center justify-center px-5 py-24 sm:py-20">
          <div className="mx-auto w-full max-w-md text-center">
            <div className="flex justify-center">
              <Avatar
                src={referrer.avatar_url}
                alt={referrer.username ?? ""}
                size="lg"
                fallback={referrer.username ?? "?"}
              />
            </div>

            <h1
              className="mt-5 text-balance text-xl font-semibold sm:mt-6 sm:text-3xl"
              style={{ letterSpacing: "-0.03em" }}
            >
              {headline}
            </h1>
            <p className="mt-2 text-base text-invite-muted sm:text-xl">{subline}</p>

            {/* Stats row */}
            <div className="mt-8 flex justify-center gap-6 sm:mt-10 sm:gap-10">
              {streak > 0 && (
                <div>
                  <p className="text-[0.6rem] uppercase tracking-widest text-landing-dim sm:text-[0.65rem]">
                    Streak
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 font-mono text-base font-medium tabular-nums text-accent sm:text-lg">
                    <Flame size={14} className="sm:h-4 sm:w-4" />
                    {streak}d
                  </p>
                </div>
              )}
              <div>
                <p className="text-[0.6rem] uppercase tracking-widest text-landing-dim sm:text-[0.65rem]">
                  This Week
                </p>
                <p className="mt-1 font-mono text-base font-medium tabular-nums text-accent sm:text-lg">
                  ${formatCurrency(weeklySpend)}
                </p>
              </div>
              <div>
                <p className="text-[0.6rem] uppercase tracking-widest text-landing-dim sm:text-[0.65rem]">
                  {monthName}
                </p>
                <p className="mt-1 font-mono text-base font-medium tabular-nums text-accent sm:text-lg">
                  ${formatCurrency(monthlySpend)}
                </p>
              </div>
            </div>

            {/* CTA */}
            <div className="mt-8 sm:mt-10">
              <Link
                href="/signup"
                className="inline-block rounded bg-accent px-8 py-3 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-90 sm:px-10 sm:py-3.5"
              >
                Claim Your Profile
              </Link>
              <p className="mt-3 text-xs text-landing-dim sm:text-sm">
                One command. See where you rank.
              </p>
            </div>
          </div>
        </main>

        <Footer hideLogo />
      </div>
    </div>
  );
}
