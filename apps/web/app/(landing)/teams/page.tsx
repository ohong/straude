import type { Metadata } from "next";
import Link from "next/link";
import { Footer } from "@/components/landing/Footer";
import { BoltIcon } from "@/components/landing/icons";
import { SharingDisclosure } from "@/components/app/workspaces/SharingDisclosure";
import { buttonStyles } from "@/components/ui/Button";
import { Icon } from "./Icon";
import { TeamDemo } from "./TeamDemo";
import { PilotProposal } from "./PilotProposal";

const title = "Straude Teams — Is your team getting value from AI coding tools?";
const description = "For startup engineering leaders. Explore a private weekly review of Claude Code and Codex adoption, check seat costs and share what works.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/teams" },
  openGraph: { title, description, url: "/teams" },
  twitter: { title, description },
};

const container = "mx-auto w-full max-w-6xl px-4 sm:px-8";
const linkStyle = "underline underline-offset-4 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-4";

function StartPilot() {
  return (
    <Link href="/workspaces" prefetch={false} className={buttonStyles({ className: "gap-2 whitespace-nowrap" })}>
      Start a team pilot <Icon name="arrow" className="hidden size-4 sm:block" />
    </Link>
  );
}

export default function TeamsPage() {
  return (
    <>
      <nav aria-label="Straude Teams" className={`${container} flex items-center justify-between gap-2 py-3 sm:py-4`}>
        <Link href="/" className="flex items-center gap-1 whitespace-nowrap font-mono text-base font-bold tracking-tight sm:text-xl">
          <BoltIcon className="size-5 text-accent sm:size-6" />
          STRAUDE <span className="ml-1 hidden font-normal text-muted min-[350px]:inline">/ Teams</span>
        </Link>
        <div className="flex items-center gap-5 whitespace-nowrap text-sm font-medium lg:gap-7">
          <a href="#sample-report" className="hidden hover:underline min-[850px]:inline">Interactive demo</a>
          <a href="#setup" className="hidden hover:underline md:inline">How it works</a>
          <a href="#pricing" className="hidden hover:underline sm:inline">Pricing</a>
          <StartPilot />
        </div>
      </nav>

      <main id="main-content">
        <header className="relative isolate overflow-hidden border-b border-muted/20 bg-background">
          <div className={`${container} pt-4 md:py-7 lg:py-8`}>
            <p className="font-mono text-xs uppercase tracking-wide text-muted">
              For <span className="hidden sm:inline">startup </span>founders, CTOs &amp; engineering leads
            </p>
            <h1 className="mt-3 text-[clamp(2rem,10vw,2.75rem)] md:text-[clamp(2.75rem,5vw,4.25rem)] font-semibold leading-[1.02] tracking-[-0.055em]">
              Are your AI seats<br />paying off?
            </h1>
            <p className="mt-3 max-w-lg text-pretty leading-normal text-foreground/80 md:max-w-[50%] xl:text-lg">
              Track Claude Code and Codex adoption, find your <a href="#break-even" className={`whitespace-nowrap ${linkStyle}`}>break-even point</a> and swap tips in a private weekly review.
            </p>
            <p className="mt-3 flex items-center gap-2 text-xs text-muted sm:text-sm">
              <Icon name="lock" className="size-4 shrink-0" /> No prompts, code or individual rankings.
            </p>
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none relative -z-10 mt-1 ml-auto aspect-[1680/622] w-[72%] max-w-112 bg-[url('/images/teams/ridge.webp')] bg-cover mix-blend-multiply md:absolute md:right-0 md:bottom-0 md:mt-0 md:w-[54%] md:max-w-[54rem] md:mask-l-from-75% md:mask-l-to-90% [[data-theme=dark]_&]:bg-[url('/images/teams/ridge-night.webp')] [[data-theme=dark]_&]:mix-blend-screen"
          />
        </header>

        <TeamDemo />

        <div className={`${container} py-12 sm:py-16`}>
          <section id="setup" aria-labelledby="setup-heading" className="grid scroll-mt-8 gap-6 border-b border-muted/25 pb-12 md:grid-cols-2 md:gap-12">
            <div>
              <h2 id="setup-heading" className="text-3xl font-semibold tracking-tight">Your first two weeks</h2>
              <p className="mt-3 max-w-md leading-relaxed text-muted">
                Sign in and create a private workspace. Send each colleague an invitation link tied to their email address. Each person chooses whether to connect a work-only device or OS account through the{" "}
                <Link className={linkStyle} href="/cli">Straude CLI</Link>. Sharing starts the next UTC day.
              </p>
              <p className="mt-3 max-w-md leading-relaxed text-muted">
                Check for gaps together, export the report and bring one workflow to your next team review. The social features and seat calculator are previews in this demo.
              </p>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer font-semibold underline underline-offset-4">What can teammates see?</summary>
                <div className="mt-3"><SharingDisclosure /></div>
              </details>
            </div>
            <PilotProposal />
          </section>
          <section id="pricing" aria-labelledby="pricing-heading" className="grid scroll-mt-8 gap-6 pt-12 md:grid-cols-2 md:gap-12">
            <div>
              <h2 id="pricing-heading" className="text-3xl font-semibold tracking-tight">Free for the pilot</h2>
              <p className="mt-3 max-w-md leading-relaxed text-muted">
                We’re looking for two teams to try a private weekly review in January 2027. Personal use stays free.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-5">
                <StartPilot />
                <a href="mailto:hey@straude.com?subject=January%20Teams%20pilot" className={`text-sm ${linkStyle}`}>Talk to Straude</a>
              </div>
            </div>
            <div>
              <h3 className="font-mono text-xs uppercase tracking-wider text-muted">Proposed Teams pricing</h3>
              <p className="mt-2"><strong className="text-3xl font-semibold">$12</strong> per engineer per month</p>
              <p className="mt-3 max-w-md leading-relaxed text-muted">
                That’s $120 a month for 10 engineers. We’re testing this price with pilot teams. No card required and no automatic charges.
              </p>
            </div>
          </section>
        </div>
      </main>
      <div className="bg-landing-bg"><Footer /></div>
    </>
  );
}
