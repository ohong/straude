import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: { canonical: "/privacy" },
  title: "Privacy Policy — Straude",
  description:
    "How Straude collects, uses, and protects your data. Learn about the information we gather from your Claude Code sessions and your rights.",
};

export default function PrivacyPage() {
  return (
    <>
      <Navbar variant="light" />
      <main id="main-content" className="bg-background py-32 text-foreground md:py-40">
        <article className="mx-auto max-w-2xl px-6 md:px-8">
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Privacy Policy
          </h1>
          <p className="mt-2 text-sm text-muted">
            Last updated: December 21, 2026
          </p>

          <div className="mt-10 space-y-8 text-[0.9375rem] leading-relaxed text-foreground/80">
            <section className="rounded-lg border border-border bg-subtle px-5 py-5">
              <h2 className="text-lg font-bold text-foreground">
                What automatic usage sync sends
              </h2>
              <p className="mt-2">
                Automatic usage sync does not upload prompts, conversations,
                source code, project files, or raw session logs. If you choose
                to share a screenshot, it may contain this information.
              </p>
              <p className="mt-2">
                The CLI runs{" "}
                <a
                  href="https://github.com/ryoppippi/ccusage"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent underline underline-offset-2 hover:no-underline"
                >
                  ccusage
                </a>{" "}
                locally to calculate daily token counts and estimated costs by
                tool and model. Personal sync also sends your time zone, a persistent
                installation ID, the device name (your hostname by default),
                and any previous device ID used to match your records. Requests
                include the collector version, pricing mode, source IDs, request
                ID, and daily content hashes for reconciliation. Private workspace
                sync sends daily totals in UTC with the source and installation
                IDs. Enrollment includes the device name.
              </p>
              <p className="mt-2">
                You can verify this yourself: the CLI is{" "}
                <a
                  href="https://github.com/ohong/straude"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent underline underline-offset-2 hover:no-underline"
                >
                  open source
                </a>
                , and running{" "}
                <code className="rounded bg-background px-1.5 py-0.5 text-xs font-medium">
                  npx straude --dry-run
                </code>{" "}
                collects usage without submitting it.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                1. Information We Collect
              </h2>
              <p className="mt-2">When you use Straude, we collect:</p>
              <ul className="mt-2 list-disc pl-6 space-y-1">
                <li>
                  <strong>Account information:</strong> email address, username,
                  and profile details provided during signup
                </li>
                <li>
                  <strong>Usage data:</strong> daily totals and the device and
                  sync details listed above
                </li>
                <li>
                  <strong>CLI analytics:</strong> separately from usage sync, the
                  CLI sends PostHog operational events by default. These include
                  your username or a device identifier, commands, versions,
                  detected tools, timings, outcomes, and aggregate usage.
                  Set <code>STRAUDE_TELEMETRY_DISABLED=1</code> or{" "}
                  <code>DO_NOT_TRACK=1</code> to disable these events.
                </li>
                <li>
                  <strong>Website analytics, when you opt in:</strong> page views and
                  basic interaction data via Vercel Analytics and PostHog
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                2. How We Use Your Information
              </h2>
              <p className="mt-2">We use your information to:</p>
              <ul className="mt-2 list-disc pl-6 space-y-1">
                <li>Provide and maintain the Service</li>
                <li>Display your activity on feeds and leaderboards</li>
                <li>Send notifications about interactions with your content</li>
                <li>Improve the Service based on usage patterns</li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                3. Data Visibility
              </h2>
              <p className="mt-2">
                New profiles start private. During setup or in Settings, you can make your
                profile and synced posts public and join the leaderboards. Private activity
                is visible to you and your existing followers. New followers must request
                access. Review requests in Notifications.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                4. Data Storage
              </h2>
              <p className="mt-2">
                Your data is stored securely on Supabase infrastructure. We use
                Row Level Security policies to ensure users can only access data
                they are authorized to see.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                5. Third-Party Services
              </h2>
              <p className="mt-2">We use the following third-party services:</p>
              <ul className="mt-2 list-disc pl-6 space-y-1">
                <li>
                  <strong>Supabase:</strong> authentication and database hosting
                </li>
                <li>
                  <strong>Vercel:</strong> application hosting and analytics
                </li>
                <li>
                  <strong>PostHog:</strong> opt-in website analytics and CLI
                  operational events enabled by default
                </li>
                <li>
                  <strong>Anthropic:</strong> when you generate a caption,
                  Anthropic receives the selected screenshot URLs and accompanying
                  usage details (cost, tokens, models, and session count).
                </li>
                <li>
                  <strong>Resend:</strong> receives your email address and message
                  content to deliver welcome emails, reminders, notifications,
                  and weekly digests.
                </li>
                <li>
                  <strong>GitHub:</strong> OAuth authentication (if you sign in
                  with GitHub)
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                6. Data Retention
              </h2>
              <p className="mt-2">
                Your data is retained for as long as your account is active. You
                may request deletion of your account and associated data at any
                time.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                7. Cookies
              </h2>
              <p className="mt-2">
                We use essential cookies for authentication and session
                management through Supabase Auth, security, referral
                attribution, and storing your cookie preference. Website analytics
                stays off unless you choose to accept all cookies. We do not use
                third-party tracking cookies.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                8. Your Rights
              </h2>
              <p className="mt-2">You have the right to:</p>
              <ul className="mt-2 list-disc pl-6 space-y-1">
                <li>Access the personal data we hold about you</li>
                <li>Request correction of inaccurate data</li>
                <li>Request deletion of your data</li>
                <li>Export your data</li>
              </ul>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                9. Changes to This Policy
              </h2>
              <p className="mt-2">
                We may update this policy from time to time. We will notify
                users of significant changes via the Service.
              </p>
            </section>

            <section>
              <h2 className="text-lg font-bold text-foreground">
                10. Contact
              </h2>
              <p className="mt-2">
                Questions about this policy? Reach out via{" "}
                <a
                  href="https://github.com/ohong/straude"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent underline underline-offset-2 hover:no-underline"
                >
                  GitHub
                </a>
                .
              </p>
            </section>
          </div>
        </article>
      </main>
      <Footer />
    </>
  );
}
