"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BoltIcon } from "@/components/landing/icons";
import { Check, ArrowRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { trackActivationEvent } from "@/lib/analytics/client";
import { BuildNote } from "@/components/app/onboarding/BuildNote";
import { UsageAudience } from "@/components/app/onboarding/UsageAudience";
import { HeardAboutStep } from "@/components/app/onboarding/HeardAboutStep";
import { formatCurrency } from "@/lib/utils/format";

const SYNC_COMMAND = "npx straude@latest";
const BUNX_SYNC_COMMAND = "bunx straude@latest";
const STATUS_COMMAND = "npx straude@latest status";
const POLL_INTERVAL_MS = 4000;
const REQUEST_TIMEOUT_MS = 15_000;
const STALL_HINT_MS = 45_000;
const WAIT_TIMEOUT_MS = 5 * 60_000;

interface UsageStatus {
  has_data: boolean;
  has_usage?: boolean;
  cost_usd?: number;
  total_tokens?: number;
  session_count?: number;
  top_model?: string | null;
  latest_usage_id?: string;
  latest_usage_date?: string;
  build_note_post_id?: string | null;
  latest_post_url?: string | null;
}

type SyncState =
  | { phase: "waiting" }
  | { phase: "confirming"; data: UsageStatus }
  | { phase: "success"; data: UsageStatus }
  | { phase: "error"; data?: UsageStatus; message: string; requiresLogin?: boolean; timedOut?: boolean };

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(n);
}

export default function OnboardingPage() {
  const router = useRouter();
  const [isPublic, setPublic] = useState<boolean | null>(null);
  const [username, setUsername] = useState("");
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);
  const [copyError, setCopyError] = useState(false);
  const [sync, setSync] = useState<SyncState>({ phase: "waiting" });
  const [stalled, setStalled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [surveyDone, setSurveyDone] = useState(false);
  const confirmedUsageRef = useRef<UsageStatus | null>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Profile details are optional and must never delay access to the sync command.
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    async function loadProfile() {
      try {
        const res = await fetch("/api/users/me", { signal: controller.signal });
        if (!res.ok) return;
        const profile = await res.json();
        if (!controller.signal.aborted && typeof profile.is_public === "boolean") setPublic(profile.is_public);
        if (!controller.signal.aborted && typeof profile.username === "string") {
          setUsername(profile.username);
        }
      } catch {
        // The feed and Settings remain available if this optional lookup fails.
      } finally {
        clearTimeout(timeout);
      }
    }
    void loadProfile();
    return () => {
      controller.abort();
      clearTimeout(timeout);
      clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let pollTimeout: ReturnType<typeof setTimeout> | undefined;
    let requestTimeout: ReturnType<typeof setTimeout> | undefined;
    let stallTimeout: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const startedAt = Date.now();

    if (!confirmedUsageRef.current) {
      stallTimeout = setTimeout(() => {
        if (active) setStalled(true);
      }, STALL_HINT_MS);
    }

    async function request(url: string, options?: RequestInit) {
      controller = new AbortController();
      requestTimeout = setTimeout(() => controller?.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        const payload = await response.json().catch(() => ({}));
        return { response, payload };
      } finally {
        clearTimeout(requestTimeout);
      }
    }

    async function checkUsage() {
      let observedUsage = confirmedUsageRef.current;
      try {
        if (!observedUsage) {
          const { response, payload } = await request("/api/usage/status");
          if (!active) return;
          if (!response.ok) {
            setSync({
              phase: "error",
              message: response.status === 401
                ? "Your sign-in expired. Sign in again, then return here to check your sync."
                : "We could not check your usage. Your terminal can keep syncing. Try checking again.",
              requiresLogin: response.status === 401,
            });
            return;
          }
          if (!(payload.has_usage ?? payload.has_data)) {
            if (Date.now() - startedAt >= WAIT_TIMEOUT_MS) {
              clearTimeout(stallTimeout);
              setSync({
                phase: "error",
                message: "No usage received yet. Check that the command finished in your terminal, then check again.",
                timedOut: true,
              });
              return;
            }
            // Schedule only after the previous request finishes, so checks never overlap.
            pollTimeout = setTimeout(checkUsage, POLL_INTERVAL_MS);
            return;
          }
          clearTimeout(stallTimeout);
          setStalled(false);
          observedUsage = payload as UsageStatus;
          confirmedUsageRef.current = observedUsage;
        }

        setSync({ phase: "confirming", data: observedUsage });
        const { response, payload } = await request("/api/users/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            onboarding_completed: true,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        });
        if (!active) return;
        if (!response.ok) {
          setSync({
            phase: "error",
            data: observedUsage,
            message: response.status === 401
              ? "Your usage arrived, but your sign-in expired. Sign in again, then return here to finish setup."
              : typeof payload.error === "string"
                ? payload.error
                : "Your usage arrived, but we could not finish setup. Try again.",
            requiresLogin: response.status === 401,
          });
          return;
        }

        setSync({ phase: "success", data: observedUsage });
      } catch {
        if (!active) return;
        setSync({
          phase: "error",
          data: observedUsage ?? undefined,
          message: observedUsage
            ? "Your usage arrived, but we could not finish setup. Check your connection and try again."
            : "We could not check your usage. Check your connection and try again.",
        });
      }
    }

    void checkUsage();
    return () => {
      active = false;
      clearTimeout(pollTimeout);
      clearTimeout(requestTimeout);
      clearTimeout(stallTimeout);
      controller?.abort();
    };
  }, [attempt]);

  async function handleCopy(command: string, trackActivation = true) {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(command);
      if (trackActivation) {
        trackActivationEvent("sync_command_copied", {
          surface: "onboarding",
          command,
          activation_state: "sync_command_copied",
          is_authenticated: true,
        });
      }
      setCopiedCommand(command);
      clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = setTimeout(() => setCopiedCommand(null), 2000);
    } catch {
      setCopiedCommand(null);
      setCopyError(true);
    }
  }

  const data = "data" in sync ? sync.data : undefined;

  return (
    <>
      <div className="mb-8">
        <BoltIcon className="size-6 text-accent" />
      </div>

      <div className="flex items-center gap-2">
        {sync.phase === "success" && <Check size={20} className="text-accent" aria-hidden="true" />}
        <h1 className="text-balance text-2xl font-medium">
          {sync.phase === "success" ? "Your first sync is complete" : data ? "Your usage arrived" : "Sync your first session"}
        </h1>
      </div>
      <p className="mt-1 mb-6 text-pretty text-sm text-muted">
        {data
          ? "Your logged spend and tokens are ready. Keep syncing to build your history and streak."
          : "Run this command in the terminal on the computer where you use your coding agent. Sign in when prompted, then return here."}
      </p>

      {isPublic !== null && <UsageAudience initialPublic={isPublic} />}

      {data ? (
        <dl className="grid grid-cols-2 gap-3">
          <div className="rounded border border-border bg-subtle px-4 py-3">
            <dt className="text-xs text-muted">Logged spend</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">${formatCurrency(data.cost_usd)}</dd>
          </div>
          <div className="rounded border border-border bg-subtle px-4 py-3">
            <dt className="text-xs text-muted">Logged tokens</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{formatTokens(data.total_tokens ?? 0)}</dd>
          </div>
          <div className="rounded border border-border bg-subtle px-4 py-3">
            <dt className="text-xs text-muted">Latest usage model</dt>
            <dd className="mt-1 break-words text-sm font-medium">{data.top_model ?? "Not reported"}</dd>
          </div>
          <div className="rounded border border-border bg-subtle px-4 py-3">
            <dt className="text-xs text-muted">Latest usage date</dt>
            <dd className="mt-1 text-sm font-medium tabular-nums">
              {data.latest_usage_date ? <time dateTime={data.latest_usage_date}>{data.latest_usage_date}</time> : "Not reported"}
            </dd>
          </div>
        </dl>
      ) : (
        <>
          <div className="space-y-2">
            <div className="flex items-center gap-2 rounded border border-border bg-subtle p-3">
              <label htmlFor="sync-command" className="sr-only">Sync command</label>
              <input
                id="sync-command"
                readOnly
                value={SYNC_COMMAND}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 bg-transparent font-[family-name:var(--font-mono)] text-sm focus-visible:outline-2 focus-visible:outline-accent"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleCopy(SYNC_COMMAND)}
                aria-label="Copy sync command"
                className="shrink-0"
              >
                {copiedCommand === SYNC_COMMAND ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                <span className="ml-1.5">{copiedCommand === SYNC_COMMAND ? "Copied" : "Copy"}</span>
              </Button>
            </div>
            <div className="flex items-center gap-2 rounded border border-border/70 bg-subtle/60 px-3 py-2">
              <label htmlFor="bunx-sync-command" className="shrink-0 text-xs text-muted">Bun:</label>
              <input
                id="bunx-sync-command"
                readOnly
                value={BUNX_SYNC_COMMAND}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 bg-transparent font-[family-name:var(--font-mono)] text-xs text-foreground focus-visible:outline-2 focus-visible:outline-accent"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleCopy(BUNX_SYNC_COMMAND)}
                aria-label="Copy bunx sync command"
                className="shrink-0"
              >
                {copiedCommand === BUNX_SYNC_COMMAND ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span className="ml-1.5">{copiedCommand === BUNX_SYNC_COMMAND ? "Copied" : "Copy"}</span>
              </Button>
            </div>
          </div>
          <p className="mt-1.5 text-pretty text-xs text-muted" role="status">
            {copyError
              ? "Clipboard access was blocked. Select a command above and copy it manually."
              : copiedCommand === SYNC_COMMAND || copiedCommand === BUNX_SYNC_COMMAND
                ? "Copied to clipboard"
                : "Requires Node.js 20 or later (or Bun). No global install needed."}
          </p>
          <p className="mt-4 text-pretty text-xs leading-relaxed text-muted">
            Straude uses ccusage to read local usage from supported coding agents, including Claude Code and Codex. The first sync checks your last three days.
          </p>
          <p className="mt-3 text-pretty text-xs leading-relaxed text-muted">
            Only aggregate stats leave your machine: token counts, cost, and model names. Your prompts, code, and conversations stay private.{" "}
            <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">Privacy policy</Link>
          </p>
        </>
      )}

      {sync.phase === "waiting" && (
        <div className="mt-4 space-y-3">
          <p role="status" className="rounded border border-border bg-subtle px-4 py-4 text-pretty text-sm text-muted">
            Waiting for your first sync. This page checks automatically.
          </p>
          {stalled && (
            <SyncTroubleshooting
              timedOut={false}
              copiedCommand={copiedCommand}
              onCopy={(command) => handleCopy(command, false)}
            />
          )}
        </div>
      )}
      {sync.phase === "confirming" && (
        <p role="status" className="mt-4 text-sm text-muted">Finishing setup…</p>
      )}
      {sync.phase === "error" && (
        <div className="mt-4 space-y-3">
          <div className="rounded border border-border p-4">
            <p role="alert" className="text-pretty text-sm text-error">{sync.message}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setStalled(false);
                  setSync(data ? { phase: "confirming", data } : { phase: "waiting" });
                  setAttempt((value) => value + 1);
                }}
              >
                {data ? "Retry setup" : "Check again"}
              </Button>
              {sync.requiresLogin && <Link href="/login?next=%2Fonboarding" className="text-sm underline underline-offset-2">Sign in again</Link>}
            </div>
          </div>
          {sync.timedOut && !data && (
            <SyncTroubleshooting
              timedOut
              copiedCommand={copiedCommand}
              onCopy={(command) => handleCopy(command, false)}
            />
          )}
        </div>
      )}

      {sync.phase === "success" && data?.build_note_post_id && <BuildNote postId={data.build_note_post_id} />}

      {sync.phase === "success" && !surveyDone && (
        <HeardAboutStep onDone={() => setSurveyDone(true)} />
      )}

      {sync.phase === "success" && surveyDone && (
        <>
          <div className="mt-6 space-y-3">
            <Link
              href="/usage"
              className="inline-flex w-full items-center justify-center rounded-[4px] bg-accent px-4 py-3 text-sm font-semibold text-accent-foreground transition-[filter,background-color,color,transform] duration-150 hover:brightness-90 active:scale-[0.97] active:brightness-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              View my usage
              <ArrowRight size={16} className="ml-1.5" aria-hidden="true" />
            </Link>
            <div className="flex flex-wrap items-center gap-3">
              {data?.latest_post_url && (
                <Button type="button" variant="secondary" onClick={() => router.push(data.latest_post_url!)} className="flex-1 py-3">View synced post</Button>
              )}
              <Button type="button" variant="secondary" onClick={() => router.push(username ? `/u/${username}` : "/feed")} className="flex-1 py-3">
                {username ? "View your profile" : "Go to your feed"}
              </Button>
            </div>
          </div>
          <p className="mt-4 text-center text-pretty text-sm text-muted">
            Make it yours: <Link href="/settings" className="underline underline-offset-2 hover:text-foreground">add a handle and profile details</Link> (optional).
          </p>
        </>
      )}

      {sync.phase !== "success" && (
        <>
          <Button type="button" onClick={() => router.push("/feed")} variant="secondary" className="mt-6 w-full py-3">Explore without syncing</Button>
          <p className="mt-4 text-center text-pretty text-xs text-muted">Your handle and profile details are optional. Add them in Settings after your first sync.</p>
        </>
      )}
    </>
  );
}

function SyncTroubleshooting({
  timedOut,
  copiedCommand,
  onCopy,
}: {
  timedOut: boolean;
  copiedCommand: string | null;
  onCopy: (command: string) => void;
}) {
  return (
    <section
      aria-label="Sync troubleshooting"
      className="rounded border border-border bg-subtle/60 p-4 text-left text-xs text-muted"
    >
      <h2 className="text-sm font-medium text-foreground">
        {timedOut ? "Still no sync? Try these quick checks" : "Taking longer than usual? Quick checks"}
      </h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-4 leading-relaxed">
        <li>
          <span className="font-medium text-foreground">Finish signing in:</span> if the CLI opened a browser tab, complete login there and return to your terminal.
        </li>
        <li>
          <span className="font-medium text-foreground">No usage logged yet:</span> Straude reads your last 3 days of local usage. Run a prompt in your coding agent first.
        </li>
        <li>
          <span className="font-medium text-foreground">Unsupported agent:</span> automatic sync currently reads local logs from Claude Code and Codex.
        </li>
        <li>
          <span className="font-medium text-foreground">Stale npx cache:</span> try the Bun command above or run{" "}
          <code className="font-[family-name:var(--font-mono)] text-foreground">npx --yes straude@latest</code>.
        </li>
      </ul>
      <div className="mt-3 border-t border-border/70 pt-3">
        <p className="mb-1.5 text-foreground">Check what the CLI sees:</p>
        <div className="flex items-center gap-2 rounded border border-border bg-background px-2.5 py-2">
          <label htmlFor="status-command" className="sr-only">Status diagnostic command</label>
          <input
            id="status-command"
            readOnly
            value={STATUS_COMMAND}
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 bg-transparent font-[family-name:var(--font-mono)] text-xs text-foreground focus-visible:outline-2 focus-visible:outline-accent"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onCopy(STATUS_COMMAND)}
            aria-label="Copy status diagnostic command"
            className="shrink-0"
          >
            {copiedCommand === STATUS_COMMAND ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            <span className="ml-1.5">{copiedCommand === STATUS_COMMAND ? "Copied" : "Copy"}</span>
          </Button>
        </div>
      </div>
    </section>
  );
}
