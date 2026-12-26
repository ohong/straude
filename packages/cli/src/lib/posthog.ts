import { homedir } from "node:os";
import type { EventMessage, PostHog } from "posthog-node";
import { CLI_VERSION } from "../config.js";

// Public PostHog project key (write-only, designed for client-side embedding).
// Same key as the web bundle's NEXT_PUBLIC_POSTHOG_KEY so CLI events and web
// events show up under the same users when a session is identified.
const PUBLIC_KEY = "phc_mTjaDJWefPyBXvVuugNXJVKbzc5MRE8uQ22hZJ8kcfYo";
const PUBLIC_HOST = "https://us.i.posthog.com";

const optedOut =
  truthyEnv(process.env.STRAUDE_TELEMETRY_DISABLED) ||
  truthyEnv(process.env.DO_NOT_TRACK) ||
  // Never send events from test runs.
  Boolean(process.env.VITEST) ||
  process.env.NODE_ENV === "test";

const apiKey =
  optedOut ? undefined : process.env.POSTHOG_API_KEY ?? PUBLIC_KEY;
const host = process.env.POSTHOG_HOST ?? PUBLIC_HOST;

// No-op stub used when telemetry is disabled
const noop = new Proxy({} as PostHog, {
  get: () => () => Promise.resolve(),
});

const HOME = homedir();
const HOME_RE = HOME ? new RegExp(escapeRegex(HOME), "g") : null;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Recursively replace the user's home directory in any string with `~` so
 * stack traces, error messages, and other free-form payload don't leak the
 * absolute path of the user's machine.
 */
function scrubHome(value: unknown): unknown {
  if (typeof value === "string") {
    return HOME_RE ? value.replace(HOME_RE, "~") : value;
  }
  if (Array.isArray(value)) return value.map(scrubHome);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubHome(v);
    }
    return out;
  }
  return value;
}

function beforeSend(event: EventMessage | null): EventMessage | null {
  if (!event) return event;
  if (event.properties) {
    event.properties = scrubHome(event.properties) as Record<string, unknown>;
  }
  // Stamp every event with the CLI version so we can attribute regressions.
  event.properties = {
    cli_version: CLI_VERSION,
    ...(event.properties ?? {}),
  };
  return event;
}

function truthyEnv(value: string | undefined): boolean {
  if (!value) return false;
  const v = value.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export function createLazyPostHog(
  key: string,
  hostUrl: string,
  loadClient: () => Promise<PostHog> = () =>
    import("posthog-node").then(
      ({ PostHog: PostHogClient }) =>
        new PostHogClient(key, {
          host: hostUrl,
          flushAt: 1,
          flushInterval: 0,
          // Raw exception messages and stacks can contain paths, hostnames, or
          // collector stderr. telemetry.ts sends allowlisted diagnostics and a
          // fresh sanitized Error for Error Tracking, plus a one-way fingerprint.
          enableExceptionAutocapture: false,
          before_send: beforeSend,
        }),
    ),
): PostHog {
  let clientPromise: Promise<PostHog | null> | null = null;
  let pending: Promise<void> = Promise.resolve();

  const getClient = (): Promise<PostHog | null> => {
    if (!clientPromise) {
      clientPromise = (async () => {
        try {
          return await loadClient();
        } catch {
          return null;
        }
      })();
    }
    return clientPromise;
  };

  const enqueue = <K extends "capture" | "captureException" | "alias" | "identify">(
    method: K,
    args: Parameters<PostHog[K]>,
  ): void => {
    const clientReady = getClient();
    pending = pending
      .then(() => clientReady)
      .then((client) => {
        if (!client) return;
        (client[method] as (...params: Parameters<PostHog[K]>) => unknown)(...args);
      })
      .catch(() => {
        // Telemetry must never surface an unhandled rejection.
      });
  };

  const flushAndShutdown = async (
    method: "_shutdown" | "shutdown",
    shutdownTimeoutMs?: number,
  ): Promise<void> => {
    if (!clientPromise) return;
    await pending;
    const client = await clientPromise;
    if (!client) return;
    await client[method](shutdownTimeoutMs);
  };

  return {
    capture: (...args: Parameters<PostHog["capture"]>) => enqueue("capture", args),
    captureException: (...args: Parameters<PostHog["captureException"]>) =>
      enqueue("captureException", args),
    alias: (...args: Parameters<PostHog["alias"]>) => enqueue("alias", args),
    identify: (...args: Parameters<PostHog["identify"]>) => enqueue("identify", args),
    _shutdown: (shutdownTimeoutMs?: number) => flushAndShutdown("_shutdown", shutdownTimeoutMs),
    shutdown: (shutdownTimeoutMs?: number) => flushAndShutdown("shutdown", shutdownTimeoutMs),
  } as unknown as PostHog;
}

// For short-lived CLI processes: load the SDK lazily on first event and flush
// immediately after every event so non-telemetry runs (e.g. --version, --help,
// opted-out runs) never pay the posthog-node import cost.
export const posthog: PostHog = apiKey
  ? createLazyPostHog(apiKey, host)
  : noop;
