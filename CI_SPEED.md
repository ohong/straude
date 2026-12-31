# Straude CI speed, December 29, 2026

A clean `bun run ci` took **23.07s → 8.35s (2.76×)** on the development Mac. The same command on GitHub-hosted Ubuntu took **37.23s → 26.63s (1.40×)**. The warm Mac result was **11.64s → 6.26s (1.86×)**. The clean Mac run cleared the 2× target. There is no measured 4× improvement or 2× end-to-end hosted improvement.

The [current policy](docs/DECISIONS.md#move-pull-request-checks-off-github-actions-2026-12-25) uses the local command and Vercel previews. The heavyweight GitHub Actions workflow became [opt-in](https://github.com/ohong/straude/commit/0572039ea1d68bfc2a31b49986334ae5678fca9d) and was [removed in #227](https://github.com/ohong/straude/pull/227). Its 3m56s historical median included different work. The benchmarks keep the automatic PR workflow off. The weekly compatibility check is the one comparison with a failing historical baseline.

## Recommended order

| Change | Before → after (median) | 30 days at observed volume | Risk |
|---|---|---|---|
| [#233 Parallel local checks](https://github.com/ohong/straude/pull/233) | 23.07s → 8.35s clean, 63.8% less | 18m50s → 6m49s for 49 clean invocations, saving 12m01s | Medium. Higher peak CPU and memory |
| [#235 Installed CLI checks](https://github.com/ohong/straude/pull/235) | 82.51s → 56.05s, 32.1% less on the slowest Linux/Windows check | 2m45s → 1m52s for two tags, saving 53s of critical-path work | Medium. Concurrent fixture homes and limited macOS samples |
| [#236 Daily stats](https://github.com/ohong/straude/pull/236) | 5s → 3s job, 40% less using a recorded capture | 2m25s → 1m27s for 29 checks, saving 58s | Low. Depends on the GitHub contents API |
| [#234 Weekly ccusage](https://github.com/ohong/straude/pull/234) | 23s failing → 21s passing, 8.7% less workflow time | 1m55s → 1m45s for five checks, saving 10s | Low. Restores an unbuilt dependency |
| [#237 Release preparation](https://github.com/ohong/straude/pull/237) | 18.71s → 13.29s, 28.9% less from install through tests and packing | 37.42s → 26.59s for two tags, saving 10.83s | Low. Exposes missing dependency declarations |

**Expected provider savings are $0.** [Standard public Actions compute is free](https://docs.github.com/en/billing/concepts/product-billing/github-actions). Time savings use unrounded medians before rounding totals. The local estimate uses 49 historical PR events as a proxy for invocations. If all 49 were warm, the saving would be 4m24s. Do not add local, hosted, overlapping matrix or historical run times together.

## Verification on the PR branches

Each PR had three GitHub Actions runs. Thirteen of 15 passed. All 29 jobs that acquired runners passed. The other four could not acquire macOS runners. Temporary read-only comparisons used only these dated branches. The final changes remove them. #234 ran the existing manually dispatched workflow directly. There were no new test suites. A paired workflow runs both versions, so its overall duration is longer than either command.

### The normal gate

[Run 1](https://github.com/ohong/straude/actions/runs/52583471633), [run 2](https://github.com/ohong/straude/actions/runs/52583645532) and [run 3](https://github.com/ohong/straude/actions/runs/52583665576) compared `6401193f` and `b8cff2e1` on GitHub Ubuntu with Node 24 and Bun 1.3.3. The local machine was an Apple Silicon development Mac with Node 26.5.0 and the same Bun version. The owner's Mac mini was not measured. Times exclude workspace installation.

| Platform / state | Before, seconds | After, seconds | Median reduction |
|---|---|---|---:|
| Mac, clean | 25.632 / 23.071 / 20.887 | 8.258 / 13.187 / 8.347 | 63.8% |
| Mac, warm | 13.762 / 11.638 / 10.671 | 6.930 / 6.258 / 5.919 | 46.2% |
| Ubuntu, clean | 40.24 / 37.23 / 32.51 | 27.54 / 26.63 / 23.50 | 28.5% |
| Ubuntu, warm | 16.18 / 14.51 / 12.49 | 11.92 / 11.67 / 9.38 | 19.6% |

The baseline and candidate alternated which ran first. A clean invocation had no Turbo, TypeScript or ESLint results or built CLI/shared output. The next invocation reused the same workspace. Each invocation passed 7 shared, 171 web and 157 CLI tests. The migration guard runs first. Turbo schedules up to four tasks, allowing Knip, zero-warning lint and independent workspace checks to overlap. The CLI uses the shared build once, while standalone typechecking still builds it.

An early local run exposed an inbox test that could fire focus before the first prefetch. It now waits for the original conversation and an idle client. No timeout changed. Temporary probes confirmed that an unused source file and a lint warning still fail the gate. A separate final warm run passed all 335 tests in 13.68s of Turbo time under heavy local load. It had no paired baseline and is excluded from the three-pair median.

### Release CLI

[Preparation run 1](https://github.com/ohong/straude/actions/runs/52587538222), [run 2](https://github.com/ohong/straude/actions/runs/52587585900) and [run 3](https://github.com/ohong/straude/actions/runs/52587590873) on `260f8cdf` measured 13.861 → 10.022s, 18.718 → 13.294s and 18.709 → 13.369s. Separate cold Bun caches installed 1,618 → 352 packages on Ubuntu. The tests reuse the bundle generated by npm’s prepack hook. All six builds passed 157 tests, retained their source map and produced byte-identical tarballs (SHA-256 `63584e38ca038c836a036525ed0d1b5bb4504ea0e8d27071a5b42dbc7bbdff0b`). Local preparation took 11.36s → 9.47s.

The installed-package comparison at `fe371241` used the [published 0.4.2 tarball](https://github.com/ohong/straude/releases/tag/straude%400.4.2) for both scripts and verified its SHA-256. The published CLI predates the [startup change in #226](https://github.com/ohong/straude/pull/226). The current CLI was tested locally. Each script had an independent npm cache and resolved ccusage 20.1.7. The existing four [slow dashboard cases](docs/DECISIONS.md#share-the-dashboard-request-budget-and-parallelize-live-reads-2026-09-28) now run together with isolated homes and tokens. Every case still waits at least 3.5s, submits once and gets one dashboard request except the transient 503 case, which gets two. Recovery and outbox assertions remain sequential. The later scenarios no longer wait for artificial dashboard latency.

| Installed-package script | Pairs | Before | After |
|---|---:|---:|---:|
| Linux, Node 20 | 3 | 43.06s | 17.22s |
| Linux, Node 22 | 3 | 44.84s | 20.01s |
| Windows, Node 20 | 3 | 69.43s | 44.07s |
| Windows, Node 22 | 3 | 75.81s | 56.05s |
| macOS, Node 20 | 1 | 48.16s | 25.88s |
| macOS, Node 22 | 1 | 50.14s | 22.70s |

For a consistent comparison, take the maximum duration over the same four Linux and Windows scripts each time, then the median. [Run 1](https://github.com/ohong/straude/actions/runs/52585635261) was 84.55 → 56.05s, [run 2](https://github.com/ohong/straude/actions/runs/52586325887) 61.92 → 44.07s and [run 3](https://github.com/ohong/straude/actions/runs/52586658271) 82.51 → 99.57s. The last Windows Node 20 measurement was slower and is included. All 14 assigned jobs passed. GitHub cancelled four macOS jobs in runs 1 and 2 after about 15 minutes without assigning a runner. Those paired workflows failed after 15m03s and 15m05s. Run 3 completed all six combinations in 8m08s, including 6m35s waiting for the last Mac. No jobs were retried. All nine scenarios passed on Linux and macOS. Windows kept its existing POSIX shell hook exclusion and passed eight.

For two releases, the sum of six platform medians estimates **11m03s → 6m12s of runner work**, saving 4m51s. This uses one observation per Node version on macOS. With the current locally built CLI the same scenarios took 35.80s → 12.71s across three pairs. A combined local check of these changes passed all 157 CLI tests, the upstream compatibility check and nine installed-package scenarios.

**Full release estimate.** The [Dec 12 release](https://github.com/ohong/straude/actions/runs/48919799396) took 162s, including 143s through verification. Holding its startup, queue and publish times fixed and subtracting 5.415s of preparation and 26.456s of installed checks gives **about 130s**. That assumes Windows stays on the critical path. No production release was triggered. The [Dec 22 release](https://github.com/ohong/straude/actions/runs/51026586554) took 42m11s including reruns and gaps. The remaining risk is macOS capacity. Combining both Node versions on one Mac would reduce runner requests but share state or serialize tests. Keep separate jobs for isolation and preserve ARM64 coverage.

### Scheduled jobs

- **Public stats.** [5s → 3s](https://github.com/ohong/straude/actions/runs/52586634894), [7s → 8s](https://github.com/ohong/straude/actions/runs/52586678092), [5s → 3s](https://github.com/ohong/straude/actions/runs/52586682906) on `c01c28e3`. Each job checked the same 907-byte Git blob and replayed the timestamp from the [last successful daily run](https://github.com/ohong/straude/actions/runs/52557722092) through a local file. The [contents API](https://docs.github.com/en/rest/repos/contents#get-repository-content) fetch is pinned to the triggering SHA. Only the fetch step receives the read-only token. Missing, stale and future timestamps still failed locally. The production request and 48-hour boundary are unchanged. Historical 12s workflow time less the measured 2s job saving gives **about 10s projected**, assuming unchanged network and queue time. No extra production requests were made.
- **Weekly ccusage.** All five prior runs, including [Dec 28](https://github.com/ohong/straude/actions/runs/52415016582), failed to import `@straude/shared/usage-protocol`. The frozen install now selects the CLI and builds shared while npm installs latest in isolation. The shell waits for both. A forced npm failure propagated exit 27 locally. [21s](https://github.com/ohong/straude/actions/runs/52584073756), [31s](https://github.com/ohong/straude/actions/runs/52584100087) and [21s](https://github.com/ohong/straude/actions/runs/52584105202) on `87e582c4` all parsed the 440,000-token fixture with 20.1.7 and rejected unpriced paid usage. Median job time fell from 16s to 13s. The historical workflow had no passing baseline, so the main benefit is restored coverage.

## Last 30 days on GitHub Actions

The window runs from 2026-11-29 18:01:27 to 2026-12-29 18:01:27 UTC, before the benchmark branches. GitHub returned **142 run IDs, 146 attempts and 728 first-attempt jobs**. Of the 94 runs with a verdict, 68 passed and 26 failed (27.7%). Three failures recovered on rerun, leaving 23 failures (24.5%). Including all 48 skipped or cancelled events in the denominator gives 18.3% initially and 16.2% finally.

**How to read the tables.** The Runs column counts unique workflow events or the named jobs they created, including cancellations and skips (C / S). The Timed column covers first attempts with a success or failure verdict. The failure rate is failed ÷ timed. Recovered counts failed first attempts that later passed under the same run ID, and, for jobs, the same job name. Final failures use the last observed verdict. Times are seconds. A dash means no measured execution. Rows overlap within a workflow.

### Workflows

| Workflow | Runs | Timed | p50 (s) | p90 (s) | Failed | Rate | Recovered | Final failures | C / S |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| CI | 66 | 55 | 236 | 937 | 19 | 34.5% | 2 | 17 | 11 / 0 |
| Claude Code | 37 | 0 | — | — | 0 | — | 0 | 0 | 0 / 37 |
| Public stats freshness | 29 | 29 | 12 | 15 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI | 2 | 2 | 553.5 | 945 | 1 | 50.0% | 1 | 0 | 0 / 0 |
| Verify personal weekly review | 3 | 3 | 186 | 250 | 1 | 33.3% | 0 | 1 | 0 / 0 |
| ccusage compatibility | 5 | 5 | 23 | 27 | 5 | 100.0% | 0 | 5 | 0 / 0 |

### Jobs

| Workflow / job | Runs | Timed | p50 (s) | p90 (s) | Failed | Rate | Recovered | Final failures | C / S |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| CI / CLI package | 65 | 61 | 30 | 35 | 0 | 0.0% | 0 | 0 | 4 / 0 |
| CI / CLI package (unexpanded matrix) | 4 | 0 | — | — | 0 | — | 0 | 0 | 4 / 0 |
| CI / CLI package (macos-latest, Node 22) | 61 | 50 | 59 | 67 | 0 | 0.0% | 0 | 0 | 11 / 0 |
| CI / CLI package (ubuntu-latest, Node 20) | 61 | 59 | 56 | 64 | 0 | 0.0% | 0 | 0 | 2 / 0 |
| CI / CLI package (ubuntu-latest, Node 22) | 61 | 59 | 53 | 60 | 0 | 0.0% | 0 | 0 | 2 / 0 |
| CI / CLI package (windows-latest, Node 22) | 61 | 59 | 99 | 116 | 0 | 0.0% | 0 | 0 | 2 / 0 |
| CI / ci | 65 | 57 | 4 | 7 | 21 | 36.8% | 2 | 19 | 8 / 0 |
| CI / native-runtime / web-runtime | 65 | 57 | 180 | 213 | 13 | 22.8% | 0 | 13 | 8 / 0 |
| CI / web-checks | 65 | 61 | 51 | 60 | 1 | 1.6% | 0 | 1 | 4 / 0 |
| CI / web-runtime (app) / web-runtime | 65 | 57 | 197 | 271 | 4 | 7.0% | 0 | 4 | 8 / 0 |
| CI / web-runtime (global) / web-runtime | 65 | 57 | 185 | 229 | 3 | 5.3% | 0 | 3 | 8 / 0 |
| Claude Code / claude | 37 | 0 | — | — | 0 | — | 0 | 0 | 0 / 37 |
| Public stats freshness / check | 29 | 29 | 9 | 12 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI / Build release candidate | 2 | 2 | 36.5 | 37 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI / Publish exact package | 2 | 1 | 16 | 16 | 0 | 0.0% | 0 | 0 | 0 / 1 |
| Release CLI / Verify (macos-latest, Node 20) | 2 | 2 | 69.5 | 79 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI / Verify (macos-latest, Node 22) | 2 | 1 | 68 | 68 | 0 | 0.0% | 0 | 0 | 1 / 0 |
| Release CLI / Verify (ubuntu-latest, Node 20) | 2 | 2 | 61 | 63 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI / Verify (ubuntu-latest, Node 22) | 2 | 2 | 59 | 61 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI / Verify (windows-latest, Node 20) | 2 | 2 | 100.5 | 103 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Release CLI / Verify (windows-latest, Node 22) | 2 | 2 | 88.5 | 92 | 0 | 0.0% | 0 | 0 | 0 / 0 |
| Verify personal weekly review / browser | 3 | 3 | 181 | 247 | 1 | 33.3% | 0 | 1 | 0 / 0 |
| ccusage compatibility / latest | 5 | 5 | 16 | 23 | 5 | 100.0% | 0 | 5 | 0 / 0 |

One CI event was cancelled before creating jobs. In four others the CLI matrix was cancelled before expansion. The 37 Claude events all skipped their job. The three weekly review browser runs came from temporary branches. Neither that workflow nor the old CI workflow is in the current tree.

### Where the old workflow spent time

The retired CI ran on 49 PR events and 17 pushes. Successful PR runs took a median 221s. Each of its three runtime jobs spent about 86s preparing an isolated environment and another 27–28s building the web app and shared code. The app browser tests took 57s and the global integration suite took 13s at the median. Those jobs overlapped. The native runtime job accounted for 13 failures. Restoring that stack would violate the database and container constraints. Its removal predates this work and contributes no savings to the PR estimates.

### Method

Use the full public history, including inactive workflows, with a fixed cutoff to exclude the measurements below.

```sh
gh run list -R ohong/straude --all --limit 1000 \
  --created '2026-11-29T18:01:27Z..2026-12-29T18:01:27Z' \
  --json databaseId,attempt,workflowDatabaseId,workflowName,name,event,headSha,headBranch,createdAt,startedAt,updatedAt,status,conclusion,url
gh run view "$id" -R ohong/straude --attempt "$n" \
  --json databaseId,attempt,createdAt,startedAt,updatedAt,status,conclusion,jobs
gh api "repos/ohong/straude/actions/runs/$id/attempts/$n/jobs?per_page=100"
```

- The API total matched the 142 IDs. Each attempt's job count fit one page and matched its total. Cross-checking reruns with `gh run view --attempt` confirmed the job IDs. Of 764 returned job rows, 28 were earlier results carried into later attempts (start before the new attempt). Removing those left 736 job executions or skipped/cancelled records, including eight new records on reruns.
- Workflow wall time spans creation to first-attempt completion (`updatedAt`), including queueing. Job wall time spans `started_at` to `completed_at`. Do not sum overlapping jobs to estimate elapsed wall time. p50 is the median, averaging the middle pair for even N. p90 is the nearest rank, sorted item `ceil(0.9 × N)`. With two releases, p90 is just the slower one.
- The three recovered workflows were [CI on Dec 22](https://github.com/ohong/straude/actions/runs/50933475648), [another CI run](https://github.com/ohong/straude/actions/runs/51028983528) and [CLI release 0.4.2](https://github.com/ohong/straude/actions/runs/51026586554). All four failed attempts had a macOS ARM64 Node 22 job cancelled after about 900s without acquiring a runner. The CI aggregate failed twice and later passed. The release blocked publication until attempt three. These are flaky workflows by the rerun definition. **No individual test was shown to fail and then pass on a rerun.** The five ccusage failures all failed to load the shared module. A new commit or a cancelled job later passing does not count as a flaky test.

## Coverage, coordination and open questions

- **Who owns workflows?** For the Dec 29 CI speed work, `codex/ci-speed-2026-12-29` and its suffixed branches own Straude's `.github/workflows` changes. All changes use the same dedicated checkout and branch from [main at 6401193f](https://github.com/ohong/straude/tree/6401193fc853ab668195a1c236bd69382ca0e225). Before each push, check the other work read-only, the published refs, open PRs, the worktree and the diff. Reuse published CI work if it overlaps. If it would import unrelated files, defer that change. No overlapping workflow edits were found.
- **Which work stays separate?** Reserve the API test, notifications page, sidebar and leaderboard routes, Supabase auth and middleware, and changelog for `codex/straude-224-safe-extract-20261229`. Reserve the integration DB helper, usage submission tests, contributor and local development guides, changelog and run log for `codex/straude-214-supabase-fixtures-20261229`. The cost work on `codex/ci-cost-cuts-20261229` excludes Straude. No changes to those branches or files are needed.
- **What about DB coverage?** [Web Vitest](apps/web/vitest.config.ts) selects runtime tests. The [separate integration config](apps/web/vitest.integration.config.ts) needs a real database. The previous [failure in integration](https://github.com/ohong/straude/actions/runs/50932900971) remains relevant to #214. No disposable hosted preview with safe isolation was established. The integration fixtures can truncate data, so never aim them at a shared or production database. Keep those tests separate. Coordinate with #214 before moving pure cases behind existing fixture or in-memory data access boundaries. Preserve actual SQL, constraints and permissions checks for an isolated, already-authorized hosted target. No database, service container, Docker action or new infrastructure is used by these changes.
- **Can we skip more?** [T3 Code CI](https://github.com/pingdotgg/t3code/blob/96675ece1e02a0d74458f35f4c77793e654fed80/.github/workflows/ci.yml#L12-L53) cancels obsolete PR runs, selects affected packages, defaults to full checks when change detection fails and uses sparse checkouts. Its [release workflow](https://github.com/pingdotgg/t3code/blob/96675ece1e02a0d74458f35f4c77793e654fed80/.github/workflows/release.yml#L678-L831) shares a JS bundle across targets. Straude can reuse build output, overlap independent tasks, and install fewer packages. There is no automatic PR workflow left to cancel. Do not cancel releases or path-filter scheduled freshness, upstream compatibility or any of the six release checks. Added shards would repeat setup for small suites. No test was removed, retried, quarantined or moved out of an active gate.
- **What gets cached?** Retain Turbo's local shared build and typecheck cache, the existing TypeScript incremental state and ESLint cache. Keep the migration check, Knip, strict lint and every test invocation live. The CLI's Turbo invocation relies on [TURBO_HASH](https://turborepo.dev/docs/reference/system-environment-variables) and the existing upstream build edge. Avoid storing dependency trees, caching the resolution of ccusage@latest, or adding remote cache storage.
- **Why no previews?** The public repo uses standard Actions runners, but the linked web project can build Git branches even for CLI-only changes. All five PRs share [one exclusion](https://github.com/ohong/straude/commit/813420a0c90736474ddb2b08a52f7bb9860fe6ce) in the web project's [Git deployment configuration](https://vercel.com/docs/project-configuration/git-configuration). Only branch names matching `codex/ci-speed-2026-12-29*` are excluded. The Vercel project returned no deployments for the measured commits. The rule remains in the diffs so subsequent pushes to these branches also stay excluded. Production, other branches, crons and Web Analytics remain unchanged.
- **What is safe to infer?** The local invocation count, future macOS queue time and future production response time are unknown. Keep those estimates separate from observations. These comparisons create no tags or deployments. They make no changes to secrets, branch protection, billing or automatic merging.

## Runner recommendation

**Keep GitHub's standard runners.** This [public repository uses free standard compute](https://docs.github.com/en/billing/concepts/product-billing/github-actions). Even a faster third-party runner cannot lower a zero-dollar compute bill. The remaining high-impact delay is waiting for a Mac to be assigned.

For workflows still on main, the 30-day window had 50 assigned jobs across all attempts. Linux used 667s (42 jobs), Windows 378s (4) and macOS 278s (4). Total runner work was **22m03s**. Unassigned cancellations, skipped jobs, retired CI, the one-off review workflow and benchmark runs are excluded. The sum includes concurrent work. The wall time of a single PR depends on its slowest sequence of jobs.

| Platform | Speed estimate for that workload | Gross cost for the same 30 days at observed durations |
|---|---|---|
| [GitHub standard](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) | Measured baseline, 22m03s | $0 for the public repo |
| [Blacksmith](https://www.blacksmith.sh/pricing) | 1.14× or 19m18s if its advertised 2× applies to one quarter of the work | Entry prices of $0.004 Linux, $0.008 Windows and $0.08 macOS per minute. [Rounding up each job](https://www.blacksmith.sh/blog/runner-pricing-models-for-bursty-ci) gives 44 × $0.004 + 8 × $0.008 + 7 × $0.08 = **$0.80** before the 3,000 equivalent minutes per organization. Could be $0 if sufficient credits apply. Entry sizes differ from GitHub. |
| [Depot](https://depot.dev/docs/github-actions/overview) | Same 1.14× at 2× compute. At the vendor's 3× ceiling, 1.20× or 18m23s | [4-core Linux and Windows plus macOS](https://depot.dev/docs/github-actions/runner-types) at $0.012, $0.016 and $0.08 per minute. (667 × $0.012 + 378 × $0.016 + 278 × $0.08) / 60 = **$0.60** usage before allowances. The [Developer plan](https://depot.dev/pricing) starts at **$20/month** with 2,000 included runner minutes. Do not assume every platform is covered. |

The model holds 75% of runtime fixed and varies the other 25% by a CPU speed factor, so estimated time is `1,323 × (0.75 + 0.25 / factor)` seconds. The CPU share is a sensitivity assumption. No third-party runner was benchmarked. Setup, network, deliberate delays and runner queues limit gains, and [Depot also documents macOS capacity limits](https://depot.dev/docs/github-actions/runner-types#macos-runners). No signup, provider change or billing action was taken.
