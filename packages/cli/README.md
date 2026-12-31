# straude CLI

Push your AI coding-agent usage stats to [Straude](https://straude.com).

## Quick start

```sh
npx straude@latest
# or
bunx straude
```

Running with no arguments performs a smart sync: logs you in if needed, then pushes any usage since your last sync.

## Requirements

- Node.js `^20.20.0 || >=22.22.0`
- Local session data from any source supported by ccusage.

Straude invokes its installed [`ccusage`](https://github.com/ccusage/ccusage) dependency directly. It accepts any stable release `>=20.0.26`, while the repository lockfile keeps CI reproducible. Fresh Straude installs can therefore resolve newer collector support, including a future major whose output still satisfies Straude's strict schema and accounting checks; an existing installation keeps its current `node_modules` until the package is reinstalled or upgraded. Live LiteLLM pricing is required, and Straude retries when a first-party model on Claude Code or Codex has tokens but no price. For sources handled only by ccusage, Straude omits unpriced third-party models and their tokens. Straude uses ccusage's unified per-agent report, so future source and model IDs do not need a Straude allowlist update.

## Supported coding agents

The bundled ccusage 20.0.26 release detects all 18 sources by default: **Claude Code, Codex, OpenCode, Amp, Droid, Codebuff, Hermes Agent, pi-agent, Goose, OpenClaw, Kilo, Kimi, Qwen, GitHub Copilot CLI, Gemini CLI, Grok Build CLI, Antigravity, and Z Code**. You can sync any one source or combine several on the same day. Claude Code and Codex are optional.

Straude also reads Antigravity, Gemini CLI, and OpenCode logs locally to supplement ccusage. These collectors use published API rates when available and keep tokens at $0 for unknown prices and free models. Recorded OpenCode costs take precedence, including zero.

For example, Gemini CLI sessions under `~/.gemini/tmp`, Qwen chats under `~/.qwen/projects`, and Grok sessions under `~/.grok/sessions` are collected automatically. ccusage also respects `GEMINI_DATA_DIR`, `QWEN_DATA_DIR`, and `GROK_HOME` overrides. Run `npx straude@latest --dry-run` to inspect collected totals before submitting them.

Straude preserves source IDs emitted by ccusage, including compatible custom IDs and sources added by later compatible releases. This does not add parsers for unsupported agents: **Mistral Vibe is not a built-in source in ccusage 20.0.26**. Support follows the installed collector release, not unreleased upstream documentation. See the [ccusage 20.0.26 source adapters](https://github.com/ccusage/ccusage/tree/v20.0.26/rust/adapters).

## Commands

### Default (smart sync)

```sh
straude
```

- First run: opens a browser tab to authenticate, then pushes the last 3 days.
- Subsequent runs: recheck the last committed date for late activity and process up to 7 consecutive days, including that date.
- Collector upgrade: the next normal sync rechecks the last 30 days.
- Explicit backfill: `straude push --days 30` reads the maximum 30-day window.
- Already synced today: rechecks today for new activity.

### `login`

```sh
straude login
```

Authenticate with Straude via browser OAuth. Saves a token to `~/.straude/config.json`.

### `push`

```sh
straude push [options]
```

Push usage data to Straude.

| Flag | Description |
|---|---|
| `--date YYYY-MM-DD` | Push a specific date (must be within the last 30 days) |
| `--days N` | Push the last N days (max 30) |
| `--dry-run` | Preview what would be submitted without posting |
| `--timeout N` | Set the ccusage timeout in seconds (default 240) |
| `--api-url URL` | Use a custom API base URL. Sign in with `straude login --api-url URL` before switching servers. |
| `--non-interactive` | Never open a browser or wait for login |

### `status`

```sh
straude status
```

Show your current streak, weekly spend, token usage, and global rank.

### `devices`

```sh
straude devices
straude devices merge <candidate-uuid>
straude devices keep-separate <candidate-uuid>
```

List or resolve ambiguous installation identities. Automatic merging requires
matching hostnames, at least two identical source-level overlap dates, and no
divergent overlap; ambiguous candidates remain quarantined until resolved.

### Private workspaces

Run `straude workspace connect <workspace-id>` to preview sharing. Repeat with
`--work-only` on a dedicated work device or OS account to confirm. Starting
the next UTC day, pushes go only to that workspace. Existing connections include
Antigravity, Gemini CLI, and OpenCode automatically. Run `straude workspace status`
to check the first and latest receipts.

### Automatic sync

```sh
straude --auto                 # Daily launchd/cron job
straude --auto --time 14:30    # Choose the local run time
straude --auto hooks           # Claude Code SessionEnd hook
straude --no-auto              # Disable the configured mechanism
straude auto                   # Show sync status and sign-in recovery
straude auto logs              # Inspect scheduler output
```

The OS scheduler is supported on macOS and Linux. Claude Code hooks work anywhere Claude Code supports `SessionEnd`; Windows does not support the OS scheduler.

`straude auto` shows the last successful submission for the current account. After an authentication failure, it shows a sign-in instruction. Run `straude login` in an interactive terminal, then run `straude` to retry pending usage. A dry run or empty scan does not count as a successful submission.

## Examples

```sh
# First-time setup
npx straude@latest

# Daily sync (run this from a cron job or shell startup)
straude

# Collect usage without submitting it
straude push --dry-run

# Backfill the last 3 days
straude push --days 3

# Push a specific date
straude push --date "$(date +%F)"

# Check your stats
straude status
```

## Config

Credentials are stored in `~/.straude/config.json` (mode `0600`, owner-only).
The installation UUID is stored separately in `~/.straude/machine_id`, so
deleting the config does not create a second logical device. Server aliases are
scoped to the Straude account, so account switches on the same machine remain
independent. Switching accounts or servers disables the configured automatic sync.
Personal sync saves validated requests in `~/.straude/pending-sync.json` before
submission. Each date has a SHA-256 hash of its canonical usage. Retryable dates
stay queued. The CLI reports permanently rejected dates and removes them from
automatic retries.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Complete, empty, or safely coalesced work |
| `1` | Permanent input, configuration, collection, or identity error |
| `2` | Non-interactive authentication required |
| `75` | Retryable network, service, pricing, lock, or partial failure |

## Telemetry

The CLI sends operational events (command name, CLI version, success/failure outcomes, timings, and aggregate counts such as `days_pushed` and `total_cost_usd`) to Straude's PostHog project. It does not send prompts, code, conversation content, or raw ccusage rows. The configured home-directory prefix is replaced with `~` in free-form telemetry before transmission.

To opt out, set either env var:

```sh
export STRAUDE_TELEMETRY_DISABLED=1
# or the unix-standard:
export DO_NOT_TRACK=1
```
