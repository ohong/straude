# Local Development Environment

Run Straude locally without production Supabase credentials.

## Quick Start

The native Supabase runtime requires macOS 14+ on Apple Silicon or Linux x64
or arm64 with glibc 2.35+. On Windows or an Intel Mac, use the
[Docker alternative](#docker-alternative).

From the repo root, with Bun installed:

```bash
bun install
bun run local:stack:setup --runtime native
bun --cwd apps/web dev
```

The native Supabase stack runs without Docker. Setup writes the worktree's
endpoints and keys to `apps/web/.env.local`. Run `bun run local:seed` for demo
accounts and content.

- `bun run local:stack:status` shows the worktree stack's status and endpoints.
- `bun run local:stack:down` stops the stack and retains its data.
- `bun run local:stack:reset` deletes existing rows and reruns migrations and
  the SQL seed on a running stack.

Only `local:stack:setup` and `local:stack:up` accept
`--runtime auto|docker|podman|native`. Use `local:stack:up --runtime native` to
restart the stack without updating the app's env file.

The root [`.env.example`](../.env.example) lists repo-wide secrets and hosted
integrations. Local development does not require a hosted Supabase project.
For integration tests that use custom endpoints, supply both
`SUPABASE_TEST_API_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and
`SUPABASE_TEST_DB_URL` from the same stack.

## Browser checks

Use `bun run --cwd apps/web test:e2e:core` for the everyday journeys on a disposable local stack. Use `bun run --cwd apps/web test:e2e` for the full suite.

Pull requests run the core journeys. Apply the `ci:full-browser` label to run the complete suite on the same PR head before merging. Main and merge-queue runs always use the full suite. Both modes retain the database integration tests and packaged CLI platform checks.

## Verify private workspace sharing and weekly reports

Use the disposable local stack. These tests refuse non-loopback app/database URLs, create fictional accounts in two workspaces, and remove their own fixtures. They temporarily backdate source consent using the local admin fixture so a historical week can be exercised without waiting a day; the product enrollment API does not permit this.

```bash
bun run local:stack:setup --runtime native
bun run --cwd packages/cli build
cd apps/web
set -a
. ./.env.local
set +a
POSTHOG_API_KEY= NEXT_PUBLIC_POSTHOG_KEY= NEXT_PUBLIC_APP_URL=http://localhost:3099 \
  PLAYWRIGHT_USE_DEV_SERVER=1 bun run test:e2e e2e/private-workspaces.spec.ts --reporter=list
```

The browser test covers personal recap → workspace creation → email-bound invitation acceptance → sharing preview → built CLI enrollment/status → setup/weekly report → CSV → removal. It checks direct database/RPC access, revoked invitations, exclusion of personal history and public publication, no-data/zero/stale states, retries, declined token regressions, keyboard forms, and a narrow layout. A separate test runs actual native Codex log collection through the built CLI and private API. CI builds that CLI before browser tests and runs both tests.

The native collector needs online pricing access. Some intercepted cloud networks cannot be trusted by the bundled collector's native TLS implementation. Do not disable certificate checks. For independent local UI/API verification only, set `STRAUDE_E2E_SKIP_NETWORK_COLLECTOR=1`; Playwright explicitly reports the native collection test skipped. Run the default command or hosted CI before claiming that boundary passed.

Sanitized screenshots, CSV and CLI receipts are saved under `apps/web/test-results/private-workspaces-evidence/` and uploaded by CI as `private-workspace-walkthrough`. General Playwright traces can contain authentication material and are not included in that artifact.

For a manual walkthrough, use two local accounts with private profiles. Review `/recap`, create a workspace at `/workspaces`, generate an invitation link for the other account, and accept it after reading the sharing disclosure. On an exclusively work-only device or OS account with the compatible CLI installed, run `straude login`, then `straude workspace connect <workspace-id> --work-only`. Sharing starts at the next UTC midnight. Run `straude` after that date and `straude workspace status` to confirm receipt. Refresh the workspace, compare the weekly figures and CSV, then remove the member and confirm both access and further sync fail. Past contributed totals remain. The published older CLI may lack these commands; install a built candidate for local verification.

## Docker alternative

With Docker Desktop running, use the worktree stack with
`bun run local:stack:setup --runtime docker`, then run `bun --cwd apps/web dev`.

The legacy Supabase Docker workflow also works:

```bash
bun run local:setup
bun --cwd apps/web dev
```

`local:setup` runs `local:up`, `local:env`, and `local:seed`. Use
`bun run local:down` to stop the legacy containers and `bun run local:reset`
to rebuild the local database from migrations and `supabase/seed.sql`.

## Demo Accounts

After `bun run local:seed`:

- `mark@local.straude` / `password123`
- `alice@local.straude` / `password123`

Useful URLs:

- `http://localhost:3000/u/mark`
- `http://localhost:3000/u/alice`

## Generated Files

### `apps/web/.env.local`

`local:stack:setup` and `local:env` both write this file. The env writer accepts
regular files and rejects symlinks so one worktree cannot overwrite another's
environment. Use `local:env --status-file <path>` to read saved CLI status output,
or `--output <path>` to write a separate file.

If it already exists, the generator updates the managed keys and preserves
unknown custom keys you may have added manually.

### `supabase/seed.sql`

This file provisions local storage buckets that production normally gets outside
the migration path:

- `avatars`
- `post-images`
- `dm-attachments` (private, to match production expectations for direct-message attachments)

## Missing Env Behavior

When Supabase env is missing in development:

- page requests are redirected to `/dev/local-env`
- API requests return `503` with setup steps

This avoids the previous hard crash from `createServerClient(...)` before the
developer even had a chance to finish setup.

## Troubleshooting

### Docker daemon not running

If `bun run local:up` fails with a Docker daemon error:

1. Launch Docker Desktop
2. Wait for Docker to finish starting
3. Retry `bun run local:up`

### App still using hosted credentials

Rerun the setup command for your runtime to refresh `apps/web/.env.local`.

### Empty app after startup

Rerun:

```bash
bun run local:seed
```

### Full reset for the legacy Docker stack

```bash
bun run local:reset
bun run local:env
bun run local:seed
```
