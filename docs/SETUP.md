# Developer Setup Guide

## Prerequisites

- **Bun** >= 1.3.3 (pinned in `package.json` via `packageManager` field)
- **Node.js** >= 20 (for CLI package)
- **Git**
- Docker Desktop (for local Supabase)
- Optional hosted **Supabase** project (only if you explicitly want to connect to a remote backend)

## Repository Structure

```
straude/
├── apps/
│   └── web/          # Next.js 16 app (App Router, Turbopack)
├── packages/
│   ├── cli/          # CLI published as `straude` on npm
│   └── shared/       # Shared protocol, models, and formatting helpers
├── docs/             # Project documentation
├── supabase/         # Migrations and Supabase config
├── turbo.json        # Turborepo task config
└── package.json      # Bun workspaces root
```

Turborepo manages the monorepo with Bun workspaces (`apps/*`, `packages/*`).

## Environment Setup

1. Clone the repository and install dependencies:

```bash
git clone <repo-url> && cd straude
bun install
```

2. Choose your backend mode:

### Option A: Local Supabase (recommended)

```bash
bun run local:setup
```

This starts Supabase locally, writes `apps/web/.env.local`, and seeds demo
data. See [docs/LOCAL_DEV.md](./LOCAL_DEV.md) for the full workflow.

### Option B: Hosted Supabase

Copy the environment template:

```bash
cp .env.example apps/web/.env.local
```

3. Fill in the required environment variables:

| Variable | Required | Description |
|----------|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase publishable key (`sb_publishable_xxx`) |
| `SUPABASE_SECRET_KEY` | Yes | Supabase secret key (`sb_secret_xxx`) |
| `CLI_JWT_SECRET` | Yes | Secret for signing CLI auth tokens |
| `NEXT_PUBLIC_APP_URL` | No | App URL, defaults to `https://straude.com` |
| `RESEND_API_KEY` | No | Resend API key for emails |
| `RESEND_FROM_EMAIL` | No | Sender email, defaults to `notifications@straude.com` |
| `UNSUBSCRIBE_SECRET` | No | Signs email unsubscribe tokens |
| `ANTHROPIC_API_KEY` | No | Claude API key for AI caption generation |
| `CRON_SECRET` | Production cron jobs | Set a random secret in the Vercel production environment before deploying. Vercel sends it with each scheduled request. |
| `ADMIN_USER_IDS` | No | Comma-separated Supabase user UUIDs for admin access |

**Important:** This project uses the **new Supabase key model** (publishable + secret), not the legacy `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY`. See the CLAUDE.md Supabase Keys section for details.

## Database Setup

### Local Supabase

```bash
bun run local:up
bun run local:env
bun run local:seed
```

Reset everything from migrations:

```bash
bun run local:reset
```

### Hosted Supabase

Apply Supabase migrations to set up the schema:

```bash
supabase db push
```

Or if using the Supabase dashboard, run the migration SQL files from `supabase/migrations/` in order.

Key tables: `users`, `daily_usage`, `device_usage`, `posts`, `comments`, `kudos`, `follows`, `notifications`, `direct_messages`, `cli_auth_codes`, `achievements`, `comment_reactions`.

Storage buckets:

| Bucket | Purpose | Max file size |
|--------|---------|---------------|
| `post-images` | Post image uploads | 20 MB |
| `dm-attachments` | DM file attachments | 10 MB |

## Running Locally

### Web App

```bash
bun run dev
```

This runs `turbo dev`, which starts the Next.js dev server with Turbopack at `http://localhost:3000`.

For local Supabase development without Portless:

```bash
bun run dev:local
```

### CLI (development)

```bash
cd packages/cli
bun run build       # Compile TypeScript to dist/
node dist/index.js  # Run locally
```

Or link for local testing:

```bash
cd packages/cli
bun link
straude --version
```

## Testing

### Runtime & Invariant Tests (web, shared, CLI)

```bash
bun run test
```

Runs Vitest in Node across `packages/shared/__tests__/` (protocol/accounting contracts), `apps/web/__tests__/runtime/` (favicon decoding, public-fetch SSRF transport, and security/repo invariants), and `packages/cli/__tests__/` (built CLI, native collector, HTTP/disk integration, and pricing invariants).

### Integration Tests (web + local Supabase)

```bash
bun --cwd apps/web test:integration
```

Runs Vitest against a migrated local Supabase stack (`apps/web/__tests__/integration/`).

### End-to-End Tests

```bash
cd apps/web
bunx playwright install chromium webkit   # First time only
bun run test:e2e
```

Uses Chromium for desktop journeys and WebKit for mobile journeys. E2E specs live in `apps/web/e2e/`.

### Static Analysis & Type Checking

```bash
bun run knip         # dead files, unused exports, and dependencies
bun run lint         # ESLint across apps/web
bun run typecheck    # tsc --noEmit across all workspaces (including tests)
bun run build        # Build all packages
```

## CI Pipeline

Pull requests use a Vercel preview build and `bun run ci` on the owner's Mac mini. To repeat the Mac mini checks locally, run `bun install --frozen-lockfile` followed by `bun run ci`. This checks for dead code and unused dependencies, validates usage migrations, lints the web app, and runs type checks and fast Vitest suites across the workspaces.

Database integration and Playwright browser tests require the local Supabase stack and run [on demand](./LOCAL_DEV.md#browser-checks). `bun run ci` skips both suites.

## Project Conventions

- **Package manager**: Always use `bun` (never npm/yarn/pnpm)
- **Proxy, not middleware**: Next.js 16 uses `proxy.ts`, not `middleware.ts` — never create a `middleware.ts` file
- **Landing components**: `apps/web/components/landing/`
- **App components**: `apps/web/components/app/`
- **Shared types**: `apps/web/types/index.ts`
- The [web UI guide](../apps/web/components/ui/ui-skill.md) lists shared controls. [styles.css](../apps/web/components/ui/styles.css) defines their tokens and themes. The app loads them through `app/globals.css`.
- Use `accent` for interactive elements and emphasis.
- **Server-side env vars**: Never use `NEXT_PUBLIC_` prefix for server-only values
- **Security**: Never hardcode secrets; always use env vars via `.env.local`

## Editor Setup

The project includes a `.claude/settings.json` that runs `tsc --noEmit` as a post-edit hook. If using Claude Code, type errors surface immediately after file edits.

Pre-push hooks are available in `.githooks/pre-push`. Enable with:

```bash
git config core.hooksPath .githooks
```
