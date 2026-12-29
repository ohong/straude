# Local development speed

After a web edit, the complete local check fell from **10.533 to 7.343 s**
with `bun run check` (30% less time). All 335 regular tests passed. The full
browser suite still needs fixture services. All six comparable runs
had 36 passes, 21 failures and 13 existing skips. For test-only edits,
rerunning 20 public browser cases went from **18.009 to 7.231 s**.

Measured on 29 December 2026 from `6401193f`, on an Apple M4 Mac mini with
10 cores and 16 GB of memory. The web app requires Node 24. These runs used
Node 24.24.0 and the installed Bun 1.4.5. The lockfile and the repo's Bun
1.3.3 pin stayed unchanged. Other agents were active on the machine.

## Which changes save time?

Ranked by median seconds saved each time an agent repeats the affected
check. The comparison is one edit followed by the relevant verification,
with an occasional full gate. The rows overlap, so don't sum them. In
particular, CLI files run concurrently and work outside the slowest file
may finish without shortening the whole suite.

| Change | Before (s) | After (s) | Saved (s) | What ran on each side |
| --- | ---: | ---: | ---: | --- |
| Reuse the production build for test-only edits | 18.009 | 7.231 | 10.778 | 20 public Chromium and WebKit cases |
| Wait for interactive consent on the landing page | 4.279 | 2.416 | 1.863 | 3 Chromium cases |
| Wait for the signed-out CLI state | 5.280 | 3.451 | 1.829 | 5 Chromium cases |
| Run the complete local gate with `bun run check` | 10.215 | 8.426 | 1.789 | Same checks as `ci` after a web edit |
| Start synthetic usage collectors with Bun | 4.876 | 3.878 | 0.998 | 27 CLI sync-state cases |
| Keep the web TypeScript project open | 1.376 | 0.410 | 0.966 | Edit to completed web typecheck |
| Reuse immutable scheduler commands | 2.055 | 1.516 | 0.539 | 27 scheduler cases |
| Keep CLI types current with the existing watch flag | 0.639 | 0.271 | 0.368 | Edit to completed CLI typecheck |
| Bootstrap the CLI without web dependencies | 1.579 | 1.314 | 0.265 | Frozen install, shared output and CLI build |
| Run two local CLI smoke cases at a time | 0.732 | 0.525 | 0.207 | 14 real-binary cases |
| Rebuild the CLI with cached shared output | 0.441 | 0.253 | 0.188 | Complete bundle and source maps after an edit |
| Start web and shared watchers with `bun run dev:web` | 1.701 | 1.608 | 0.093 | First visible page, six pairs |

Each retained change received an independent code review. The focused
file comparisons alternated the old and new versions in the same checkout
(old/new, new/old, old/new) and included process startup. Use
`bun run --cwd packages/cli test <test-file>` for CLI files. For browser
specs use `bun run test:e2e:built <spec> --reporter=list`
against one unchanged local production build. Each run starts its own server.
Never use this shortcut after app, dependency or build environment changes.

<details>
<summary>Focused test and bundle samples in seconds</summary>

| Workload | Before | After |
| --- | --- | --- |
| `e2e/landing.spec.ts` | 4.860 / 4.248 / 4.279 | 2.400 / 2.416 / 2.451 |
| `e2e/golden-path/cli-verify.spec.ts` | 6.074 / 5.280 / 4.741 | 3.742 / 3.451 / 3.045 |
| `__tests__/sync-state.integration.test.ts` | 5.467 / 4.876 / 4.624 | 3.933 / 3.878 / 3.830 |
| `__tests__/scheduler.integration.test.ts` | 2.081 / 2.055 / 2.040 | 1.627 / 1.501 / 1.516 |
| `__tests__/e2e/cli-smoke.e2e.test.ts` | 1.155 / 0.728 / 0.732 | 0.528 / 0.525 / 0.523 |
| CLI bundle | 0.469 / 0.441 / 0.429 | 0.251 / 0.255 / 0.253 |
| First visible page | 2.359 / 1.706 / 1.695 / 1.711 / 1.692 / 1.598 | 1.675 / 1.623 / 2.077 / 1.581 / 1.580 / 1.592 |

</details>

### How the comparisons worked

- For a browser test edit, compare the regular Playwright command with
  `bun run test:e2e:built` using the same three spec paths
  (`e2e/landing.spec.ts`, `e2e/golden-path/landing-to-signup.spec.ts` and
  `e2e/golden-path/cli-verify.spec.ts`). Fresh builds took
  20.256 / 18.009 / 17.901 s. Reusing the artifact took
  7.245 / 7.231 / 7.173 s. All 20 test names and results matched.
  The build ID stayed unchanged on reruns, including when a dev-server
  override was set in the parent shell. The command cannot detect a stale
  artifact. Run the default command after changes to build inputs.
- The local gate ran after unique edits and alternated with the original
  `ci` script on this branch (11.655 / 10.206 / 10.215 vs
  8.426 / 8.232 / 8.942 s). It keeps Knip, migration validation and
  zero-warning ESLint, then checks types serially. The CLI typecheck can
  write shared declarations. For the test phase, `--cache=local:w` makes
  Turbo rebuild shared once before consumers start. This prevents a stale
  restored timestamp from triggering a competing build in CLI test setup.
  At most two workspaces test at once. No test results are cached.
- Both a new checkout and a second run after removing built outputs and
  touching shared source passed all 335 tests on the pinned Bun version.
  Turbo replayed all four typecheck tasks on the second run and executed
  all four test-phase tasks, including the shared build. The local gate
  separately rejected an unused file, an inert migration guard probe, a
  lint warning, a type error and a failing dashboard assertion. The original
  gate passed after removing the probes.
- The consent dialog only mounts after hydration. The test clicks the
  essential-only option, waits for dismissal, and checks both console
  messages and uncaught exceptions. The CLI sign-in button appears after
  the profile request returns 401, so it replaces three network-idle waits.
- The synthetic collectors still run out of process with real arguments
  and fixture data. Bun's automatic dotenv loading is off. The production
  collector and the Node binary under test are unchanged.
- The scheduler only shares executable files. Each test keeps its own
  home, state and failure controls. The smoke cases use per-test homes,
  assertions and cleanup. CI still uses serial smoke cases and its default
  concurrency limit.
- `typecheck:web:watch` runs the existing web project. It took 1.757 s
  to start. The next three edits took 412 / 410 / 380 ms, including file
  detection. One-shot `bun run --cwd apps/web typecheck` took
  1.628 / 1.155 / 1.376 s. A deliberately invalid assignment raised
  TS2322 and clearing the edit restored a clean check.
- The CLI already forwards watch arguments to TypeScript, so it needs no
  extra script. `bun run --cwd packages/cli typecheck` took
  1.001 / 0.639 / 0.638 s after edits to the calendar module. Adding
  `--watch --preserveWatchOutput` took 0.725 s to start and then
  300 / 271 / 271 ms per edit. Both Bun versions reported an injected
  TS2322 and recovered when the edit was undone. Standalone type watchers
  need a restart after shared edits unless shared is also being rebuilt.
- For a fresh CLI-only checkout, `bun run setup:cli` installed 194 packages
  with Bun 1.4.5 and built the real binary. Full install plus CLI build took
  1.449 / 1.579 / 1.588 s, scoped setup took 1.287 / 1.323 / 1.314 s.
  An earlier 173-package trial omitted Turbo. The final command includes
  the existing root tools and primes the local shared build.
  In a separate three-pair test, setup through the first help-text edit and
  rebuild took 2.576 s with the full install and 1.910 s with the two local
  CLI commands.
  The scoped checkout passed CLI typechecking, 157 CLI tests and 7 shared
  tests. Bun 1.3.3 also passed the CLI tests. A subsequent
  `bun install --frozen-lockfile` restored web tooling without a lockfile
  change. All temporary installs were removed.
- For `bun run build:cli`, three distinct CLI help edits produced identical
  JavaScript and source maps to `bun run --cwd packages/cli build`, byte
  for byte. CLI output was removed before each build. Changing shared
  source caused a cache miss and updated the bundle. Reverting the edit
  restored the correct output from the local cache.
- `dev:web` starts Next and the shared TypeScript watcher. It leaves the
  CLI bundle alone. Use `bun run dev` when editing the CLI too. Two sets of
  three first-page comparisons gave 1.706 → 1.675 s and 1.692 → 1.581 s.
  The table combines them. Shared changes recompiled and reverted with
  both Bun versions. Hot reload kept browser state on every run.

## Full baseline and final runs

Times are wall seconds in run order, with three samples per median. Checks ran
one at a time with Turbo restricted to local disk (`TURBO_CACHE=local:rw`).
The root command `bun run ci` is the pre-push gate. It checks Knip, usage
migrations, web lint with zero warnings, types and all regular tests. Production
builds, Playwright and database integration are separate checks.

| Task | Three baseline runs (s) | Three final runs (s) | Medians (s) |
| --- | --- | --- | ---: |
| Full frozen install | 1.780 / 0.690 / 0.710 | 1.880 / 0.760 / 0.710 | 0.710 → 0.760 |
| Cold server (`dev`) | 0.473 / 0.291 / 0.286 | 0.480 / 0.337 / 0.309 | 0.291 → 0.337 |
| First visible page (`dev`) | 2.170 / 1.678 / 1.639 | 2.782 / 1.928 / 1.878 | 1.678 → 1.928 |
| Hot reload (`dev`) | 0.138 / 0.150 / 0.161 | 0.174 / 0.160 / 0.167 | 0.150 → 0.167 |
| Typecheck | 4.822 / 0.092 / 0.083 | 0.092 / 0.085 / 0.082 | 0.092 → 0.085 |
| Typecheck after edit | 4.521 / 1.192 / 1.190 | 1.412 / 1.163 / 1.179 | 1.192 → 1.179 |
| Lint | 6.346 / 0.081 / 0.070 | 1.498 / 0.090 / 0.085 | 0.081 → 0.090 |
| Lint after edit | 1.453 / 0.762 / 0.788 | 0.737 / 0.751 / 0.791 | 0.788 → 0.751 |
| Regular tests | 6.194 / 5.548 / 5.651 | 5.876 / 4.715 / 4.468 | 5.651 → 4.715 |
| Full Playwright **failed** | 161.203 / 157.496 / 160.496 | 157.169 / 153.643 / 151.941 | 160.496 → 153.643 |
| Production build | 11.137 / 10.812 / 12.727 | 11.523 / 10.310 / 10.216 | 11.137 → 10.310 |
| Pre-push (`ci`) | 10.041 / 9.066 / 8.514 | 7.792 / 7.203 / 7.274 | 9.066 → 7.274 |
| Pre-push after edit | 10.833 / 10.533 / 9.291 | 9.384 / 9.938 / 9.162 | 10.533 → 9.384 |
| Full local gate (`ci` → `check`) | 10.041 / 9.066 / 8.514 | 6.093 / 6.289 / 6.629 | 9.066 → 6.289 |
| Full local gate after edit | 10.833 / 10.533 / 9.291 | 7.343 / 7.350 / 7.244 | 10.533 → 7.343 |
| Pre-push plus fresh build | 24.983 / 20.280 / 20.522 | 21.034 / 18.507 / 18.461 | 20.522 → 18.507 |
| Local gate plus fresh build | 24.983 / 20.280 / 20.522 | 17.284 / 19.184 / 17.795 | 20.522 → 17.795 |

The ranked comparisons above isolate one change at a time. This table
compares the original checkout with the combined changes. For example,
comparing `ci` with `check` on the same branch isolates scheduling. Comparing
the original `ci` with the final `check` also includes faster CLI tests.

- Each full install used `bun install --frozen-lockfile` in a separate
  temporary `git archive` with no `node_modules`. The local Bun package
  cache stayed available. Each installed 797 packages. Extraction and
  cleanup were outside the timer. Every copy was removed after its run.
- For `bun run dev`, dependencies and shared output were present and
  `apps/web/.next/dev` was cleared. Time ran from process launch to
  Next's ready message and then to the visible heading on `/dev/local-env`.
  Chromium was already open. Hot reload ran from writing a new heading until
  the DOM showed it. A window variable survived each edit. The file was
  restored. In the final batch, `bun run dev:web` took 0.294 s to start,
  1.756 s to show the page and 0.162 s to reload. The unchanged full
  development command and full install were slower in this batch.
- `bun run typecheck` missed all four Turbo entries on the first baseline
  run and hit all four on subsequent runs and in the final batch.
  `bun run lint` executed web lint once per batch, then hit the cache.
  The edited runs changed the page text before each invocation to exercise
  actual typechecking and linting. Use the edited rows for active work.
- `bun run test` runs all regular workspaces. `bun run build --force`
  forced the production build on every run, including when chained after
  the gate with `&&`. The original build command did not change. Small
  differences on unchanged commands may reflect disk caches or machine load.

### CLI and shared edits on the pinned Bun version

In a fresh temporary archive of this branch, Bun 1.3.3 ran a cold
`bun run check` and then three alternating pairs per edit type. Each run
changed a CLI error message or the body of the shared token formatter.
All 12 comparisons passed 335 tests. A shared edit invalidated all four
typecheck tasks, including the upstream build. The archive was removed.

| Edit | `bun run ci` (s) | `bun run check` (s) | Medians (s) |
| --- | --- | --- | ---: |
| CLI | 11.637 / 11.583 / 10.795 | 8.347 / 9.764 / 8.159 | 11.583 → 8.347 |
| Shared | 11.850 / 11.710 / 11.659 | 9.386 / 11.329 / 9.859 | 11.710 → 9.859 |

### Browser results and flakes

The full command was `bun run --cwd apps/web test:e2e --reporter=list`.
Only the Next process read the disconnected values, via a temporary
`apps/web/.env.production.local`. The first attempt omitted
`NEXT_PUBLIC_APP_URL`. It took 205.465 s and left both mobile signup cases
on the loading screen. With `http://localhost:37319` matching the selected
Playwright port, both passed. The table uses three runs with that correction.

Playwright now supplies its loopback origin for local production builds
when neither the process nor a Next production env file specifies it.
WebKit then loads the HTTP assets. Without a manually configured URL,
both mobile signup cases failed in three builds (50.995 / 49.124 /
49.390 s). With the fallback they both passed in all three builds
(14.092 / 13.210 / 12.241 s).
This fixes setup, so it is outside the ranking. CI, dev servers and
prebuilt servers keep their original environment.

All 70 case names and outcomes matched across the three baseline and three
final runs. Two navigation checks and six leaderboard checks reached pages
without live data or required a real builder. Two
public-profile, two workspace, one usage, one weekly review, three team
and four analytics tests require fixture services. The harness itself
skipped six onboarding, four settings, two installed CLI and one snapshot
case. No skip flags or retries were added. The failed suite is a diagnostic
baseline and carries no speedup claim.

The three baseline runs of each suite showed no intermittent results.
A later concurrency trial exposed one Vitest flake. In
`__tests__/runtime/inbox.test.ts:213`, “opens prefetched history at the
refreshed preview” still saw “Original” instead of “Updated” on run three.
All five inbox cases passed in each of three isolated reruns. The CI branch
in [#233](https://github.com/ohong/straude/pull/233) waits for the prefetched
conversation before firing the focus event. That file was left to its owner.

The browser results do not establish a working database or authenticated
flow. Even the passing console and missing-profile checks spent 7.3 and
7.1 seconds respectively waiting on disconnected reads.

### Setup and limitations

- Use `bun install --frozen-lockfile`. The first web or CLI command may need
  `bun run --cwd packages/shared build` because the package exports
  `dist`. Root Turbo checks build upstream packages. Use `bun run test` so
  Vitest sees the workspace configurations.
- Without Supabase variables the development app redirects to
  `/dev/local-env`. Production prerendering of `/open` failed on all three
  attempts (12.993 / 3.320 / 2.961 s). For compile verification only, the
  builds above set `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:1` with dummy
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` values.
  The expected snapshot read failed and the app rendered its existing
  unavailable state. These artifacts cannot verify real data and must never
  be deployed.
- Playwright 1.58.2 required its matching Chromium 1208 and WebKit 2248
  binaries. Different installed revisions were insufficient. Use
  `cd apps/web && bunx playwright install chromium webkit` once. For local
  HTTP with an externally built server, set `NEXT_PUBLIC_APP_URL` to the
  loopback URL matching `PLAYWRIGHT_PORT` at build time. Playwright fixtures
  read the process environment and `apps/web/.env.local` separately from
  Next's production environment.
- Playwright builds only Next. The private workspace spec launches
  `packages/cli/dist/index.js` directly. Use `bun run build:cli` before
  the full suite if it is missing or stale. Its native collector case
  depends on Docker and failed at the loopback guard before launching it.
  No container ran. The packaged CLI cases also require a matching install,
  tarball and source commit. Analytics fixtures need a loopback mail
  service and event receiver.
- No local database, container, hosted Supabase traffic, remote cache,
  deployment or paid runner is needed for the regular gate. Integration and
  database-backed browser journeys require a disposable, migrated Supabase
  stack. They must never run against a shared or production project.

## Slowest individual regular tests

These are per-case medians in milliseconds, measured in three additional
full runs with Vitest's JSON reporter. File times overlap. Summing them would
overstate wall time. The same 335 case names in 27 files passed in every
profile, with zero skips. The two longest files were CLI sync state
(4,829 → 3,978 ms) and scheduler transactions (2,818 → 2,266 ms).

| CLI file | Slowest baseline cases | Before (ms) | After (ms) |
| --- | --- | ---: | ---: |
| sync-state | Oversized snapshot and later migration authority | 788 | 645 |
| sync-state | Settle skipped split parts and count accepted usage | 588 | 496 |
| accounting-invariants | Seven calendar days with the default end date | 436 | 267 |
| sync-state | Recover split queued usage after a collector upgrade | 416 | 306 |
| sync-state | Stable installation IDs across two machines | 395 | 237 |
| scheduler | Update and remove only the generated cron entry | 291 | 207 |
| ccusage-pricing | Live pricing for the complete GPT-5.6 fixture | 277 | 261 |
| sync-state | Recover split queued usage after a rate limit | 257 | 170 |
| sync-state | Preserve an obsolete larger day when syncing today | 233 | 187 |
| sync-state | Skip only historical automatic regressions on replay | 232 | 266 |

The final top ten also included the scheduler's rename and account-switch
case at 212 ms. It displaced rate-limit recovery. Times for unchanged
cases also moved as other processes competed for CPU.

These were the ten slowest **passing** browser cases on the disconnected
baseline. Durations come from the Playwright list reporter. Failed and
skipped cases are counted separately above.

| Browser case | Before (ms) | After (ms) |
| --- | ---: | ---: |
| Golden path console checks | 7,300 | 7,300 |
| Missing profile recovery | 7,100 | 7,100 |
| Landing page hydration | 2,100 | 224 |
| CLI authorization heading | 1,200 | 1,100 |
| Mobile WebKit signup form | 775 | 829 |
| CLI sign-in button | 684 | 105 |
| CLI authorization code | 676 | 116 |
| CLI return URL through signup and login | 535 | 537 |
| Mobile WebKit empty email validation | 372 | 358 |
| Browser back navigation | 264 | 225 |

The landing page's Feed and Leaderboard navigation cases entered the final
top ten at 208 and 197 ms, replacing the CLI sign-in button and code checks.

## Trials left out

- Switching the web suite from forked processes to worker threads broke
  both New York daylight-saving checks in `personal-review.test.ts`.
  The worker read 09:00 instead of noon and 21:00 instead of 23:00.
  The trial stopped at the first regression (169 of 171 passed). Keep the
  fork pool and the timezone assertions.
- Bun's workspace filter waited for the shared watcher to exit before
  starting Next. Bun 1.3.3 lacks the newer parallel flag. Turbo's dependency
  filter launched both watchers on the installed and pinned versions.
- Vitest's experimental transform cache reduced the web median from
  2.002 to 1.692 s. Same-size source and assertion edits were detected.
  A disposable archive exposed a stale import after a package export
  changed. Including the shared manifest fixed that case, but adding
  `format.js` beside `format.ts` still passed 31 tests with a warm cache
  and failed on a cold run. Both cache commits were reverted.
- Node's compile cache in web test workers was slower (2.598 → 3.124 s).
  A separate 23 MB compile cache for Knip and ESLint made little difference
  (0.631 → 0.640 s and 0.694 → 0.686 s).
- ESLint's content cache saved time when 100 files changed timestamps
  without changing contents (1.932 → 0.655 s). For a normal single-file
  edit it was slower (0.645 → 0.670 s). Both variants enforced zero
  warnings in an isolated checkout. Keep the existing metadata cache.
- Running Knip under Bun took 0.501 s vs 0.622 s with Node. The gate keeps
  the pre-push runtime so that plugin and module resolution stay identical.
- Vitest watch mode was slower than single-file runs after including file
  detection. Dashboard took 276 vs 229 ms and notifications 518 vs 487 ms.
  The initial wrapper also failed the repo's workspace-script invariant.
  It was removed without changing the invariant.
- A web-only check that overlapped web typechecking with Vitest passed
  twice, then hit the inbox race. It was dropped. The retained full gate
  finishes typechecking before it runs tests.
- Reducing each test workspace to 30% of the machine's CPUs improved the
  test phase in two batches (6.083 → 5.733 s and 5.990 → 5.622 s).
  The full check after an edit barely moved (9.104 → 9.010 s). Reversing
  the order on Bun 1.3.3 made it slower (8.361 → 8.408 s). All 335 tests
  passed on each run. The worker limit stayed unchanged.
- The first parallel gate let the CLI typecheck rebuild shared declarations
  alongside web readers. Review caught this race. The retained command
  trades a small part of the speedup for explicit ordering.
- Running 20 public browser cases against Next dev took 74.819 s compared
  with 18.360 s including a production build. Each landing-page navigation
  retried a disconnected read. All 20 passed in all six runs. This result
  is specific to the disconnected environment.

## Boundaries

The only Vercel edit is an exact `git.deploymentEnabled` exclusion for
`codex/dev-speed-2026-12-29` in `apps/web/vercel.json`, the project root.
Preserve both exclusions if combining it with the CI branch. No workflow,
lockfile, TypeScript project, Analytics or deployment command changed.
Root `package.json` changes add only local scripts, leaving `ci` unchanged.
The root `AGENTS.md` was absent and ignored by Git. It is now tracked
explicitly. Generated Next instructions in `apps/web` remain ignored.

The CI work in [#233](https://github.com/ohong/straude/pull/233) owns
`bun run ci`, Turbo scheduling and the inbox focus race. The other active
branches own hosted workflows, the packaged CLI harness, web product code,
database fixtures and product skills. Their speedups are excluded here.
Use the local scripts in this checkout to reproduce these numbers.

Remote caches, additional CI jobs, preview builds, paid runners and hosted
database fixtures would change cost or data exposure. They were excluded.
Only consider them separately with an explicit budget. Web Analytics remains
enabled.
