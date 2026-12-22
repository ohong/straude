import { Navbar } from "@/components/landing/Navbar";
import { Footer } from "@/components/landing/Footer";
import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: { canonical: "/cli" },
  title: "CLI Reference — Straude",
  description:
    "Complete reference for the Straude CLI — commands, flags, auto-push setup, and configuration.",
};

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[0.8125rem]">
      {children}
    </code>
  );
}

function Pre({ children }: { children: React.ReactNode }) {
  return (
    <pre className="mt-3 overflow-x-auto rounded-lg bg-subtle p-4 font-mono text-[0.8125rem] leading-relaxed">
      {children}
    </pre>
  );
}

function Flag({
  name,
  type,
  description,
  defaultValue,
}: {
  name: string;
  type?: string;
  description: string;
  defaultValue?: string;
}) {
  return (
    <li className="pb-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Code>{name}</Code>
        {type && <span className="text-xs text-muted">{type}</span>}
      </div>
      <p className="mt-0.5 text-foreground/70">
        {description}
        {defaultValue && (
          <span className="text-muted"> Default: {defaultValue}.</span>
        )}
      </p>
    </li>
  );
}

const cliFaqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: [
    {
      "@type": "Question",
      name: "How do I install the Straude CLI?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Run npx straude@latest — this logs you in and syncs today and the previous two days in one step. No global install required.",
      },
    },
    {
      "@type": "Question",
      name: "How do I track my Claude Code spending automatically?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Run straude --auto to enable daily auto-push via your OS scheduler (launchd on macOS, cron on Linux). For real-time tracking after every session, use straude --auto hooks to install a Claude Code SessionEnd hook.",
      },
    },
    {
      "@type": "Question",
      name: "What data does Straude track from Claude Code?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Straude reads your local Claude Code usage logs and tracks: cost per session, input/output tokens, models used, session count, and daily totals. Sync includes device and collector details. Separate CLI analytics are enabled by default. Set STRAUDE_TELEMETRY_DISABLED=1 to opt out.",
      },
    },
    {
      "@type": "Question",
      name: "What should I do if login fails with Rate limit check failed?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Run npx straude@latest login to rule out an old CLI, check any custom --api-url value, then retry after a minute. If the error persists against https://straude.com, it is likely a Straude service-side rate-limit dependency issue rather than a local browser or config problem.",
      },
    },
  ],
};

export default function CliReferencePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(cliFaqJsonLd) }}
      />
      <Navbar variant="light" />
      <main id="main-content" className="bg-background py-32 text-foreground md:py-40">
        <article className="mx-auto max-w-2xl px-6 md:px-8">
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            CLI Reference
          </h1>
          <p className="mt-2 text-[0.9375rem] text-foreground/80">
            Push your Claude Code and Codex usage stats to Straude.
          </p>
          <Pre>npx straude@latest</Pre>

          <div className="mt-12 space-y-10 text-[0.9375rem] leading-relaxed text-foreground/80">
            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">Quick Start</h2>
              <ol className="mt-3 list-decimal pl-6 space-y-2">
                <li>
                  Run <Code>npx straude@latest</Code> — this logs you in and
                  syncs today and the previous two days in one step.
                </li>
                <li>
                  Your profile is live at{" "}
                  <Code>straude.com/u/your-username</Code>.
                </li>
                <li>
                  Enable daily auto-push:{" "}
                  <Code>straude --auto</Code>
                </li>
              </ol>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">Commands</h2>
              <div className="mt-3 space-y-6">
                <div>
                  <h3 className="font-bold text-foreground">
                    <Code>straude</Code> or{" "}
                    <Code>straude push</Code>
                  </h3>
                  <p className="mt-1">
                    Sync your usage data. If you&apos;re not logged in, opens a
                    browser to authenticate first. This is the default command —
                    running <Code>straude</Code> with no arguments does the same
                    thing.
                  </p>
                </div>

                <div>
                  <h3 className="font-bold text-foreground">
                    <Code>straude login</Code>
                  </h3>
                  <p className="mt-1">
                    Authenticate with Straude via browser. Opens an OAuth flow
                    and polls for completion (times out after 10 minutes).
                    Credentials are saved to{" "}
                    <Code>~/.straude/config.json</Code>.
                  </p>
                </div>

                <div>
                  <h3 className="font-bold text-foreground">
                    <Code>straude status</Code>
                  </h3>
                  <p className="mt-1">
                    Show your current streak, weekly spend, leaderboard rank,
                    and shareable profile URL.
                  </p>
                </div>

                <div>
                  <h3 className="font-bold text-foreground">
                    <Code>straude auto</Code>
                  </h3>
                  <p className="mt-1">
                    Show auto-push status — whether it&apos;s enabled, the
                    scheduled time, and which scheduler is active.
                  </p>
                </div>

                <div>
                  <h3 className="font-bold text-foreground">
                    <Code>straude auto logs</Code>
                  </h3>
                  <p className="mt-1">
                    Print the last 50 lines of the auto-push log. Useful for
                    checking if scheduled pushes are running.
                  </p>
                </div>
              </div>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">Push Options</h2>
              <ul className="mt-3 space-y-3">
                <Flag
                  name="--date YYYY-MM-DD"
                  type="string"
                  description="Push a specific date. Must be within the last 30 days and not in the future."
                />
                <Flag
                  name="--days N"
                  type="number"
                  description="Push the last N days. Capped at 30."
                />
                <Flag
                  name="--dry-run"
                  description="Collect usage without submitting it."
                />
                <Flag
                  name="--timeout N"
                  type="seconds"
                  description="Subprocess timeout for data collection."
                  defaultValue="240"
                />
                <Flag
                  name="--auto"
                  description="Enable daily auto-push via OS scheduler (launchd on macOS, cron on Linux)."
                />
                <Flag
                  name="--auto hooks"
                  description="Enable auto-push via Claude Code SessionEnd hook. Pushes after every coding session instead of on a schedule."
                />
                <Flag
                  name="--time HH:MM"
                  type="string"
                  description="Set the auto-push time. Use with --auto (scheduler only)."
                  defaultValue="21:00"
                />
                <Flag
                  name="--no-auto"
                  description="Disable auto-push and remove the scheduler entry."
                />
                <Flag
                  name="--api-url URL"
                  type="string"
                  description="Override the API endpoint. For development use."
                  defaultValue="https://straude.com"
                />
              </ul>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">Auto-Push</h2>
              <p className="mt-2">
                Auto-push keeps your stats in sync without manual runs. There
                are two mechanisms:
              </p>

              <h3 className="mt-6 font-bold text-foreground">
                OS Scheduler (default)
              </h3>
              <p className="mt-1">
                Installs a system scheduler (launchd on macOS, cron on Linux)
                that runs <Code>straude push</Code> once per day at a set time.
                Survives reboots and terminal closures.
              </p>
              <Pre>{`# Enable at the default time (9 PM)
straude --auto

# Enable at a custom time
straude --auto --time 14:30`}</Pre>
              <p className="mt-3">
                A wrapper script at{" "}
                <Code>~/.straude/auto-push.sh</Code> captures your PATH at
                enable-time and falls back through <Code>straude</Code> &rarr;{" "}
                <Code>bunx</Code> &rarr; <Code>npx</Code> to find the CLI.
                Logs are written to{" "}
                <Code>~/.straude/auto-push.log</Code> and rotated at 1 MB.
                Windows is not supported.
              </p>

              <h3 className="mt-6 font-bold text-foreground">
                Claude Code Hook
              </h3>
              <p className="mt-1">
                Adds a <Code>SessionEnd</Code> hook to{" "}
                <Code>~/.claude/settings.json</Code> that runs{" "}
                <Code>straude push</Code> after every Claude Code session. No
                background process, no crontab — just a JSON entry.
              </p>
              <Pre>{`# Enable hooks-based auto-push
straude --auto hooks`}</Pre>
              <p className="mt-3 text-muted">
                Codex hook support is planned. The Codex CLI currently only
                offers a per-turn <Code>Stop</Code> hook, not a session-end
                event. We&apos;ll add Codex support once they ship their
                equivalent of <Code>SessionEnd</Code>.
              </p>

              <h3 className="mt-6 font-bold text-foreground">
                Managing auto-push
              </h3>
              <Pre>{`# Disable (works for both mechanisms)
straude --no-auto

# Check which mechanism is active
straude auto

# View scheduler logs (scheduler only)
straude auto logs`}</Pre>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">Smart Sync</h2>
              <p className="mt-2">
                When you run <Code>straude</Code> with no date flags, it figures
                out what to sync automatically:
              </p>
              <ul className="mt-3 list-disc pl-6 space-y-1">
                <li>
                  <strong>First run:</strong> backfills the last 3 days.
                </li>
                <li>
                  <strong>Collector upgrade:</strong> re-syncs the last 30 days.
                </li>
                <li>
                  <strong>Already pushed today:</strong> re-syncs today only
                  (picks up new sessions).
                </li>
                <li>
                  <strong>Gap under 7 days:</strong> syncs from your last push
                  date through today.
                </li>
                <li>
                  <strong>Gap of 7 days or more:</strong> syncs the earliest available seven-day batch within the 30-day window. Run again to continue.
                </li>
              </ul>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">
                Data Sources
              </h2>
              <p className="mt-2">
                The CLI uses one bundled{" "}
                <strong>ccusage</strong> collector. It includes all 18 sources
                supported by the current release:
              </p>
              <ul className="mt-3 list-disc pl-6 space-y-1">
                <li>
                  Claude Code, Codex, OpenCode, Amp, Droid, Codebuff, Hermes
                  Agent, pi-agent, Goose, OpenClaw, Kilo, Kimi, Qwen Code,
                  GitHub Copilot CLI, Gemini CLI, Grok Build CLI, Antigravity, and ZCode.
                </li>
              </ul>
              <p className="mt-2">
                See the{" "}
                <a
                  href="https://ccusage.com/guide/source-support-qa#source-support-q-a"
                  className="text-accent underline underline-offset-2"
                  target="_blank"
                  rel="noreferrer"
                >
                  ccusage source support guide
                </a>
                . Mistral Vibe is not currently supported by
                ccusage. The server deduplicates repeated dates safely.
              </p>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">
                Configuration
              </h2>
              <p className="mt-2">
                All state lives in <Code>~/.straude/</Code>:
              </p>
              <ul className="mt-3 list-disc pl-6 space-y-1">
                <li>
                  <Code>config.json</Code> — auth token, username, device ID,
                  auto-push settings. Permissions are set to owner-only
                  (0600).
                </li>
                <li>
                  <Code>auto-push.sh</Code> — generated wrapper script for the
                  scheduler.
                </li>
                <li>
                  <Code>auto-push.log</Code> — output from scheduled runs.
                </li>
              </ul>
              <p className="mt-3">
                On macOS, the launchd plist is written to{" "}
                <Code>
                  ~/Library/LaunchAgents/com.straude.auto-push.plist
                </Code>
                . On Linux, a tagged entry is added to your crontab.
              </p>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">
                Troubleshooting
              </h2>
              <div className="mt-3 space-y-5">
                <div>
                  <h3 className="font-bold text-foreground">
                    <Code>
                      Failed to start login: Rate limit check failed
                    </Code>
                  </h3>
                  <p className="mt-1">
                    This means Straude could not complete its server-side
                    rate-limit check before starting the browser login flow. It
                    is usually not caused by your browser, saved token, or local{" "}
                    <Code>~/.straude/config.json</Code>.
                  </p>
                  <ol className="mt-3 list-decimal space-y-2 pl-6">
                    <li>
                      Retry with the latest CLI:{" "}
                      <Code>npx straude@latest login</Code>.
                    </li>
                    <li>
                      If you use <Code>--api-url</Code>, confirm it points to
                      the Straude server you intend to use.
                    </li>
                    <li>
                      Wait a minute and retry. If the error still appears
                      against <Code>https://straude.com</Code>, treat it as a
                      Straude service issue and report the exact command and
                      timestamp.
                    </li>
                  </ol>
                </div>
              </div>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">Examples</h2>
              <Pre>{`# First-time setup — login, push, and enable auto-push
npx straude@latest --auto

# Use Claude Code hooks instead of a scheduler
straude --auto hooks

# Push last 3 days
straude --days 3

# Collect usage without submitting it
straude --dry-run

# Push a specific date
straude --date YYYY-MM-DD

# Check your stats
straude status

# Change auto-push time to 2 PM
straude --auto --time 14:00`}</Pre>
            </section>

            {/* ---------------------------------------------------------- */}
            <section>
              <h2 className="text-lg font-bold text-foreground">
                Global Flags
              </h2>
              <ul className="mt-3 space-y-3">
                <Flag
                  name="--help, -h"
                  description="Show the help text."
                />
                <Flag
                  name="--version, -v"
                  description="Print the CLI version."
                />
              </ul>
            </section>
          </div>
        </article>
      </main>
      <Footer />
    </>
  );
}
