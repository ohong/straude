"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import posthog from "posthog-js";
import { PostHogProvider as PHProvider } from "posthog-js/react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useAnalyticsConsent } from "@/components/providers/useAnalyticsConsent";
import { hasAnalyticsConsent, initializeConsentedPostHog } from "@/lib/analytics/client";

declare global {
  interface Window {
    __straudePostHogInitialized?: boolean;
  }
}

export function PostHogClientProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [ready, setReady] = useState(false);
  const analyticsConsent = useAnalyticsConsent();

  useEffect(() => {
    if (!analyticsConsent || !initializeConsentedPostHog(posthog)) {
      const readyTimer = window.setTimeout(() => setReady(false), 0);
      return () => window.clearTimeout(readyTimer);
    }
    const readyTimer = window.setTimeout(() => setReady(true), 0);
    const supabase = createClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!hasAnalyticsConsent()) return;
      if (event === "SIGNED_OUT") {
        posthog.reset();
        return;
      }
      if (
        (event === "INITIAL_SESSION" || event === "SIGNED_IN") &&
        session?.user
      ) {
        identifyUser(session.user);
      }
    });

    return () => {
      window.clearTimeout(readyTimer);
      subscription.unsubscribe();
    };
  }, [analyticsConsent]);

  return (
    <PHProvider client={posthog}>
      <WebVitalsReporter ready={ready && analyticsConsent} />
      <Suspense fallback={null}>
        <PageviewTracker ready={ready && analyticsConsent} />
      </Suspense>
      {children}
    </PHProvider>
  );
}

type WebVitalsMetric = Parameters<Parameters<typeof useReportWebVitals>[0]>[0];

type TtfbSample = {
  metric: WebVitalsMetric;
  currentUrl: string;
  pathname: string;
};

function WebVitalsReporter({ ready }: { ready: boolean }) {
  const [ttfbSample, setTtfbSample] = useState<TtfbSample | null>(null);
  const reportedMetricIds = useRef(new Set<string>());
  const reportWebVitals = useCallback((metric: WebVitalsMetric) => {
    if (metric.name !== "TTFB") return;

    setTtfbSample({
      metric,
      currentUrl: window.location.href,
      pathname: window.location.pathname,
    });
  }, []);

  useReportWebVitals(reportWebVitals);

  useEffect(() => {
    if (
      !ready ||
      !hasAnalyticsConsent() ||
      !ttfbSample ||
      reportedMetricIds.current.has(ttfbSample.metric.id)
    ) {
      return;
    }

    reportedMetricIds.current.add(ttfbSample.metric.id);
    posthog.capture("web_vital_ttfb", {
      metric_name: "TTFB",
      value_ms: ttfbSample.metric.value,
      metric_id: ttfbSample.metric.id,
      rating: ttfbSample.metric.rating,
      navigation_type: ttfbSample.metric.navigationType,
      pathname: ttfbSample.pathname,
      $current_url: ttfbSample.currentUrl,
    });
  }, [ready, ttfbSample]);

  return null;
}

function PageviewTracker({ ready }: { ready: boolean }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!ready || !pathname || !hasAnalyticsConsent()) return;
    const query = searchParams?.toString();
    const path = query ? `${pathname}?${query}` : pathname;
    const url = `${window.location.origin}${path}`;
    posthog.capture("$pageview", { $current_url: url });
  }, [ready, pathname, searchParams]);

  return null;
}

function identifyUser(user: User) {
  const meta = user.user_metadata ?? {};
  posthog.identify(user.id, {
    email: user.email,
    github_username: meta.user_name,
    avatar_url: meta.avatar_url,
  });
}
