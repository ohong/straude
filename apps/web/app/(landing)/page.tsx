import { Suspense } from "react";
import { Navbar } from "@/components/landing/Navbar";
import { Hero } from "@/components/landing/Hero";
import { Ticker } from "@/components/landing/Ticker";
import { FeaturesGrid } from "@/components/landing/FeaturesGrid";
import { ProductExplanation } from "@/components/landing/ProductExplanation";
import { PrometheusPreview } from "@/components/landing/PrometheusPreview";
import { PrivacyPledge } from "@/components/landing/PrivacyPledge";
import { WallOfLove } from "@/components/landing/WallOfLove";
import { CTASection } from "@/components/landing/CTASection";
import { Footer } from "@/components/landing/Footer";
import { LazyHalftoneCanvas } from "@/components/landing/LazyHalftoneCanvas";
import { wallOfLovePosts } from "@/content/wall-of-love";
import { getServiceClient } from "@/lib/supabase/service";
import { getOpenStatsForPage, getOpenStatsFreshness } from "@/lib/open-stats";
import { formatTokens } from "@/lib/utils/format";
import type { Metadata } from "next";

export const revalidate = 3600; // keep snapshot age visible within an hour

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  title: "Straude — Code like an athlete.",
  description:
    "Log daily usage from Claude Code, Codex, and other coding tools. Track tokens, estimated API cost, and streaks.",
};

const TICKER_FALLBACK = [
  { label: "Pace Leader", value: "---" },
  { label: "Days Logged", value: "---" },
  { label: "Tokens Processed", value: "---" },
  { label: "Estimated Cost Logged", value: "---" },
  { label: "Latest Streak Days", value: "---" },
];

async function getTickerStats() {
  const [stats, { data: topUser }] = await Promise.all([
    getOpenStatsForPage(),
    getServiceClient()
      .from("leaderboard_weekly")
      .select("username, total_output_tokens")
      .order("total_output_tokens", { ascending: false })
      .limit(1)
      .single(),
  ]);

  const freshness = getOpenStatsFreshness(stats);
  if (freshness.state === "unavailable") return TICKER_FALLBACK;

  const paceLeader = topUser
    ? `@${topUser.username} (${formatTokens(topUser.total_output_tokens)}/wk)`
    : "---";

  return [
    { label: "Pace Leader", value: paceLeader },
    {
      label: "Days Logged",
      value: stats.daysLogged?.toLocaleString("en-US") ?? "---",
    },
    { label: "Tokens Processed", value: formatTokens(stats.totalTokens) },
    {
      label: "Estimated Cost Logged",
      value: `$${Math.round(stats.totalSpend).toLocaleString("en-US")}`,
    },
    { label: "Latest Streak Days", value: stats.totalStreaks.toLocaleString("en-US") },
    {
      label: freshness.state === "stale" ? "Snapshot Stale (>48h)" : "Snapshot Captured",
      value: stats.fetchedAt.slice(0, 10),
    },
  ];
}

async function TickerWithData() {
  let items: { label: string; value: string }[];
  try {
    items = await getTickerStats();
  } catch {
    items = TICKER_FALLBACK;
  }
  return <Ticker items={items} />;
}

export default function LandingPage() {
  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-landing-bg text-landing-text">
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              name: "Straude",
              applicationCategory: "DeveloperApplication",
              operatingSystem: "macOS, Linux, Windows",
              url: "https://straude.com",
              description:
                "Log daily usage from Claude Code, Codex, and other coding tools. Track tokens, estimated API cost, and streaks.",
              offers: {
                "@type": "Offer",
                price: "0",
                priceCurrency: "USD",
              },
            }),
          }}
        />
        <LazyHalftoneCanvas />
        <div className="relative z-10">
          <Navbar />
          <main id="main-content">
            <Hero />
            <Suspense fallback={<Ticker items={TICKER_FALLBACK} />}>
              <TickerWithData />
            </Suspense>
            <div className="[content-visibility:auto] [contain-intrinsic-size:auto_600px]">
              <FeaturesGrid />
            </div>
            <div className="[content-visibility:auto] [contain-intrinsic-size:auto_600px]">
              <ProductExplanation />
            </div>
            <div className="[content-visibility:auto] [contain-intrinsic-size:auto_500px]">
              <PrometheusPreview />
            </div>
            <div className="[content-visibility:auto] [contain-intrinsic-size:auto_900px]">
              <WallOfLove posts={wallOfLovePosts} />
            </div>
            <div className="[content-visibility:auto] [contain-intrinsic-size:auto_400px]">
              <PrivacyPledge />
            </div>
            <div className="[content-visibility:auto] [contain-intrinsic-size:auto_400px]">
              <CTASection />
            </div>
          </main>
          <Footer />
        </div>
      </div>
    </div>
  );
}
