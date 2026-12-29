# Straude measurements

These observations use the application at [6401193f](https://github.com/ohong/straude/commit/6401193fc853ab668195a1c236bd69382ca0e225) on 2026-12-29 UTC. Only skill documents, the run log and the measurement query changed. The repeat used the same application and lockfile at `dd83ce31` with a pending decision-log entry. Retain earlier rows when refreshing. Date new rows, record the revision, method version, failures and retries, and copy only the latest comparable result to the [summary](../SKILL.md).

Accepted by Oscar on Dec 29, 2026 as diagnostics/planning goals, not release gates. Nothing should block a merge or deploy on these numbers.

## Reading the hosted snapshot

For **M1, M2 and M5 v1**, execute [`scripts/metrics/usage.sql`](../../../../scripts/metrics/usage.sql) as one read-only statement through Supabase `execute_sql` or its SQL editor in the authorized Straude project. Confirm the environment and full aggregate read access first. Use a separate series for a branch database. The query returns one aggregate row with two cohorts ordered newest first. It requires no refresh, secret in a command, raw export or database write.

Use the returned time. Windows end at 00:00 UTC and exclude the upper endpoint. An error, insufficient visibility, missing result or null measure is **unknown**. A zero numerator is meaningful only with a positive denominator. Keep the components of a comparison on the same snapshot. Deletions, corrections and new syncs can change a later reading, even with identical code.

| 2026-12-29 UTC · hosted Straude | M1 USD / rows | M2 reached / signups | M5 discrepancies / days | Checks |
| --- | --- | --- | --- | --- |
| 18:59:11–18:59:43 · independent SELECTs | 8,839,191.7866 / 15,076 | 7/22, prior 16/27 | 0/785 | Three separate instants, no query failures |
| 19:01:58 · single statement v1 | 8,839,283.7333 / 15,076 | 7/22, prior 16/27 | 0/785 | First combined reading, no retries |
| 19:03:05 · same-snapshot cross-check | 8,839,283.7333 / count omitted | 7/22, prior 16/27 | 0/785 | Direct sum and distinct key count agreed |
| 19:13:59 · repeat v1 | 8,839,283.7333 / 15,076 | 7/22, prior 16/27 | 0/785 | Unchanged from 19:01:58, no errors or retries |

The $91.9467 movement between live reads does not measure a code change.

Synthetic `VALUES` controls substituted for the four tables in memory. Empty inputs returned null USD, percentages and discrepancy count. A second probe had a duplicate receipt, a seed account, a receipt exactly 24 hours after signup, two devices for one day, a token discrepancy, a missing device and a missing daily row. It returned $7.00, 1/2 reached and 3/4 mismatches as expected.

## M1

**Cumulative spend logged** is explicit in [CLAUDE.md](../../../../CLAUDE.md#north-star-metric). Read `logged_usd`, cross-check with `SELECT sum(cost_usd) FROM public.daily_usage;`. Count each stored personal user-date once, across all profiles and verification states. Never add the device, agent or private workspace rows again. The public report has its own seed exclusions and capture time. [e41e319a](https://github.com/ohong/straude/commit/e41e319a4e3d96b041e8cf6430503edcd61c07e9) · `apps/web/app/admin/components/UsageValueConcentration.tsx` documents why estimated API prices cannot establish revenue.

Compare the same weekday and time seven days apart. Diagnostic growth signal **Δ > $0** keeps the focus on additional recorded work. First comparable follow-up is 2027-01-05 around 19:02 UTC. Trend **unknown** today. Reconcile declines and suspect jumps before attribution. Correcting a duplicate is a win even if the sum falls.

## M2

**Signup to a stored personal post.** Use `cohorts[0].pct` and both counts. Start with all non-seed `public.users.created_at` in the 28 UTC days ending one day ago, including people who never sync. Count a user once if an outcome within their first 24 hours has status `committed` and both usage and post IDs. The timestamp is receipt time, independent of the day being backfilled. Both personal imports and CLI submissions qualify. Exclude only the seed prefix used by `apps/web/lib/open-stats.ts`. Workspace receipts are separate.

On Nov 30–Dec 27 inclusive, 7/22 reached the outcome (31.8%). Nov 2–29 gave 16/27 (59.3%). Diagnostic target **≥50%** asks that at least half reach a result, a level the earlier sample cleared. Current status **missed**. These small cohorts do not identify a cause. Weekly rolling checks overlap. Use disjoint mature cohorts for a before/after product claim.

[9013c0eb](https://github.com/ohong/straude/commit/9013c0eb99a121f8cd2f70d6ba9a0790e9022a49) · `apps/web/lib/utils/personal-review.ts` uses committed receipts as confirmation. [95db233b](https://github.com/ohong/straude/commit/95db233b5d4323b7e9bc8bbc7e772d2538ffbadb) · `supabase/migrations/20261117000000_atomic_account_deletion.sql` removes posts and receipts while retaining daily rows. This measures retained evidence, so older readings can change. It does not prove that a person saw the post, completed the browser flow or consented to analytics. The 24-hour signup window is a proposal distinct from the web event’s clock.

## M3

**CLI collection time.** On an Apple M5 Pro, arm64 macOS 27.4, Bun 1.3.3 and Node 26.5.0, use the repository root with the frozen lockfile. Run serially with no agent data directory overrides. The benchmark builds shared code, isolates the fixture home and runs ccusage 20.0.26 offline on UTC fixtures. [50a7fdc9](https://github.com/ohong/straude/commit/50a7fdc9c75cc463d17b74e674188b9d2cfee8e6) · `packages/cli/scripts/benchmark-collector.mjs` checks the returned day count and per-agent shape.

```sh
bun install --frozen-lockfile --ignore-scripts
for run in 1 2 3; do
  STRAUDE_COLLECTOR_BENCH_ITERATIONS=20 DO_NOT_TRACK=1 STRAUDE_TELEMETRY_DISABLED=1 bun run --cwd packages/cli benchmark:collector || exit 1
done
```

Take the `days = 3` row (12 fixture sessions). Each run discards its initial timing and reports the 19th of 20 ordered warm samples as `warm_p95_ms`. Use the middle of the three run p95s, in ms. Keep noisy runs. Missing windows, a failed process or an incomplete set yield unknown. Alternate base and candidate order for a speed claim.

| Date UTC · local v1 | Initial ms | Warm medians, ms | Warm p95s, ms | Result |
| --- | --- | --- | --- | --- |
| 2026-12-29 18:59–19:03 · baseline | 51.2 / 52.9 / 72.9 | 53.6 / 52.9 / 61.5 | 59.0 / 57.9 / 77.2 | 59.0 ms, 60 warm samples, no failures or retries |
| 2026-12-29 19:13:28–19:13:46 · repeat | 77.6 / 57.6 / 68.4 | 73.5 / 69.6 / 64.4 | 83.0 / 82.8 / 69.4 | 82.8 ms, 60 warm samples, no failures or retries |

Diagnostic target **≤100 ms** reserves 2% of the five-second sync budget for this small fixture. **Met** in both sets. The three-day result rose 23.8 ms (+40.3%) on the same collector. The one-day result tied for the largest absolute increase. The runs were sequential and had no controlled difference in software. Treat the spread as a limit on attribution. Do not extrapolate to other hosts, real histories, online pricing or an upload.

| Other windows | Baseline p95s in ms | Repeat p95s in ms | Change in middle p95 |
| --- | --- | --- | --- |
| 1 day | 53.9 / 55.5 / 79.9 | 79.3 / 81.7 / 74.7 | +23.8 ms |
| 7 days | 60.3 / 88.0 / 216.0 | 78.4 / 66.7 / 77.9 | −10.1 ms |
| 30 days | 55.6 / 77.0 / 76.5 | 70.1 / 73.4 / 75.9 | −3.1 ms |

## M4

**Shared contract failures.** After the frozen install, run from the root.

```sh
bun run --cwd packages/shared test __tests__/protocol-invariants.test.ts --maxWorkers=1 --retry=0 --reporter=verbose
```

[2344f108](https://github.com/ohong/straude/commit/2344f1080a832a14d8bfe053924c3e3fbb561e2e) · `packages/shared/__tests__/protocol-invariants.test.ts` exercises conservation, invalid inputs, ordering, response parsing, private UTC rules, collector versions and model names. Count failed cases over the complete selected file. At 18:59:53 UTC on 2026-12-29, Vitest 4.1.8 ran 7/7 on the M3 host with **0 failures**, skips or retries. The 19:13:50 UTC repeat returned the same 7/7. Zero failures **met**. Check the case list if the denominator changes. This is local contract evidence. It cannot establish Postgres or installed-client compatibility.

## M5

**Device reconciliation.** Read `mismatches / checked_days`. For the seven complete UTC receipt days, deduplicate committed `(user_id, date)` pairs. Compare each current daily cost and token total to the sum over all devices for that key. Missing sides and unequal values each flag the key once. [194a4cdd](https://github.com/ohong/straude/commit/194a4cddfd1445f2629391bf7aedc7d84142b120) · `supabase/migrations/20261221090300_submit_active_account.sql` builds the daily row from device totals in the submission transaction.

Dec 22–28 inclusive gave **0/785**, meeting the zero-discrepancy guard. This checks arithmetic for committed keys. It cannot see submissions that never arrived, doubled source logs that agree at both levels, deleted receipts or the private workspace store. Investigate mismatches without repairing historical rows from this query.

## Independent gates

[60fd5e2b](https://github.com/ohong/straude/commit/60fd5e2b0bfdb93e9551825ae3513cfba522007f) · [`docs/CLI_OPERATIONS.md`](../../../../docs/CLI_OPERATIONS.md#required-alerts-and-dashboards) requires warm three-day sync p95 <5 s excluding login, submit p95 <2 s, unresolved partials <0.1%, zero invariant failures and no missed deadlines. Full release evidence is **unmeasured**. It needs timed warm attempts including errors, per-date final outcomes and deadline logs. A success-only `usage_pushed` sample misses failures.

For accounting or privacy changes, also use the relevant existing checks. From the root, after M3 setup, these all passed on 2026-12-29 at 19:02 and 19:13 UTC, with no skips or retries. Both web runs emitted the Node `DEP0205` deprecation warning for `module.register()`.

```sh
bun scripts/check-usage-migrations.mjs
bun run --cwd apps/web test __tests__/runtime/usage-view.test.ts __tests__/runtime/personal-review.test.ts --maxWorkers=1 --retry=0
DO_NOT_TRACK=1 STRAUDE_TELEMETRY_DISABLED=1 bun run --cwd packages/cli test __tests__/e2e/workspace-privacy.e2e.test.ts __tests__/accounting-invariants.test.ts __tests__/sync-state.integration.test.ts --maxWorkers=1 --retry=0
```

The migration check is static. The 49 web cases use fixtures, and 50 CLI cases include a built binary with disposable homes. The [packaged first-sync journey](../../../../apps/web/e2e/packaged-cli-first-sync.spec.ts) needs a disposable local database and loopback mail. It was not run. Never point a mutating integration suite at the observed database.
