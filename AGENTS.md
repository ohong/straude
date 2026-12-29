# Working on Straude

Use Node 24 and Bun from the repository root. Start a full checkout with
`bun install --frozen-lockfile`. For a fresh CLI-only checkout, `bun run setup:cli`
installs the root tools and builds the CLI and shared workspaces. Run the full frozen
install before web work or the final gate.

## During an edit

| Goal | Command |
| --- | --- |
| Run Next and rebuild shared on changes | `bun run dev:web` |
| Include the CLI watcher | `TURBO_CACHE=local:rw bun run dev` |
| Keep web types current | `bun run typecheck:web:watch` |
| Keep CLI types current | `bun run --cwd packages/cli typecheck --watch --preserveWatchOutput` |
| Run one web file | `bun run --cwd apps/web test __tests__/runtime/dashboard.test.ts` |
| Run one CLI file | `bun run --cwd packages/cli test __tests__/sync-state.integration.test.ts` |
| Rebuild the CLI after an edit | `bun run build:cli` |
| Check the shared protocol | `bun run --cwd packages/shared test` |
| Run all regular tests | `TURBO_CACHE=local:rw bun run test` |

Pass paths relative to the selected workspace. Add `-t "part of the test name"`
to a focused Vitest command. Use the package scripts so Vitest loads the
right configuration. The shared package exports compiled files. Before a
direct web test on a fresh checkout or after a shared edit, run
`bun run --cwd packages/shared build` unless the shared watcher is current.
Each type watcher builds shared once. If you edit shared, keep its `dev`
watcher running or restart the type watcher. Stop the type watcher before
running a full check so that only one process writes its incremental cache.

## Before handing off

Run `bun run check` for Knip, the migration guard, zero-warning web lint,
all workspace typechecks and all regular tests. The pre-push hook still
runs `bun run ci`. Keep their checks aligned. Run resource-heavy commands
one at a time.

- For production bundling, use `TURBO_CACHE=local:rw bun run build --force`
  with the appropriate build environment.
- For browser work, install the matching browsers once in `apps/web` with
  `bunx playwright install chromium webkit`. From the root, run
  `bun run --cwd apps/web test:e2e e2e/landing.spec.ts` with the relevant
  spec paths. If only browser tests changed, use
  `bun run test:e2e:built e2e/landing.spec.ts` against the last local
  production build. It cannot detect stale output. Use the regular command
  after app, shared, dependency, config or environment changes.
- Omit the paths for the full suite. Before it or `private-workspaces.spec.ts`,
  run `bun run build:cli` if the CLI is missing or stale. Playwright builds
  only Next. The native workspace case also invokes Docker and requires
  explicit authorization. Report it as blocked when those prerequisites
  are unavailable.
- Database integration (`bun run --cwd apps/web test:integration`) and
  fixture-backed browser journeys require an authorized disposable stack.
  Never point them at production or a shared project. Report blocked,
  skipped and failing cases separately.

See [DEV_SPEED.md](DEV_SPEED.md) for timings, setup traps and verification
limits.
