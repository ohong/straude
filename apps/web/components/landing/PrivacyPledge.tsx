import Link from "next/link";

const ITEMS = [
  {
    label: "Token counts",
    detail: "Input, output, and cache tokens per day.",
  },
  {
    label: "Cost",
    detail: "Estimated daily cost at API prices.",
  },
  {
    label: "Model names",
    detail: "Which models you used — Opus, Sonnet, GPT, etc.",
  },
  {
    label: "Device and sync details",
    detail: "Persistent installation ID, device name (your hostname by default), time zone, collector version, source IDs, pricing mode, request ID, and daily hashes.",
  },
];

export function PrivacyPledge() {
  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 border-t border-landing-border">
      {/* Section title block */}
      <div className="lg:col-span-4 border-b border-r-0 lg:border-r border-landing-border p-8 lg:p-16 flex flex-col justify-end bg-landing-bg">
        <h2 className="text-landing-text text-xl font-medium tracking-[-0.03em] leading-tight text-balance mb-2">
          Privacy-first
          <br />
          design.
        </h2>
        <p className="font-[family-name:var(--font-mono)] text-sm uppercase tracking-wider text-landing-muted">
          WHAT YOU SHARE
        </p>
      </div>

      {/* Content */}
      <div className="lg:col-span-8 border-b border-landing-border flex flex-col">
        {ITEMS.map((item) => (
          <div
            key={item.label}
            className="flex items-start gap-6 border-b border-landing-border px-8 py-6"
          >
            <span className="font-[family-name:var(--font-mono)] text-sm text-accent shrink-0 w-8">
              [&bull;]
            </span>
            <div>
              <p className="font-medium text-landing-text">{item.label}</p>
              <p className="font-[family-name:var(--font-mono)] text-xs text-landing-muted mt-0.5">
                {item.detail}
              </p>
            </div>
          </div>
        ))}

        <div className="px-8 py-6 space-y-3 flex-1">
          <p className="text-sm text-landing-muted leading-relaxed">
            Automatic sync never uploads prompts, code, conversations, or
            project files. The CLI runs{" "}
            <a
              href="https://deepwiki.com/ryoppippi/ccusage"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline underline-offset-2 hover:no-underline"
            >
              ccusage
            </a>{" "}
            locally to calculate daily totals from supported coding tools.
          </p>
          <p className="text-sm text-landing-muted leading-relaxed">
            Separately, the CLI sends operational events and aggregate usage to
            PostHog by default. Set <code>STRAUDE_TELEMETRY_DISABLED=1</code> or{" "}
            <code>DO_NOT_TRACK=1</code> to opt out.
          </p>
          <div className="pt-1">
            <Link
              href="/privacy"
              className="font-[family-name:var(--font-mono)] text-sm text-landing-muted hover:text-landing-text transition-colors"
            >
              &gt; READ_FULL_POLICY
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
