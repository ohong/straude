# Straude CLI 0.2 Operations

This runbook covers the server rollout, alerts, historical repair, rollback,
and the evidence required to close the July 23 CLI reliability audit. It does
not authorize a production deploy by itself.

## Release order

For the December 21 fixes, deploy the web release that reads prompts and
counts submissions through the service client before applying
`20261221090800_prompt_author_visibility.sql`. Apply the usage migrations
through `20261221090700` in timestamp order before running repairs or rollbacks.

### Original CLI 0.2 rollout

1. Apply `20260723133731_usage_submission_v2.sql` and
   `20260723135641_usage_reconciliation.sql` to an isolated staging database.
   Run `bun run --cwd apps/web test:integration` and retain the output.
2. Apply those same reviewed migrations to production before deploying this
   server. Both v1 and v2 submissions use `submit_usage_day_v2`; deploying first
   interrupts all syncs. The tables are additive, and existing server code
   continues to use `device_usage` and `daily_usage`. Confirm function access
   is restricted to `service_role`, then deploy the server and verify a v1 sync.
   There is no percentage routing flag. Roll back the server deployment if
   needed; keep the additive tables and ledger.
3. After the server accepts v2 and remains healthy for 24 hours, create the
   `straude@0.2.0` tag. The release workflow publishes only the tarball already
   tested on Linux, macOS, and Windows with Node 20 and 22, then attaches that
   tarball and `SHA256SUMS` to the GitHub release.
4. After 48 healthy hours, run historical repair in bounded batches. Verify a
   representative rollback before completing all batches.
5. V1 has no default cutoff. Set `STRAUDE_USAGE_V1_CUTOFF=YYYY-MM-DD` only after
   publishing the compatible CLI and verifying adoption. Keep compatibility for
   one further release, then remove it after observing no v1 traffic.

## Snapshot recovery

Trusted online ccusage snapshots can update prices and token categories while
preserving or increasing each source's total tokens. If the server rejects a smaller
snapshot, it rejects the whole date with `usage_regression_rejected`. During incremental
sync and collector upgrades, CLI 0.4.1 and later warn and advance past earlier
dates with this error. The server keeps its existing data. Skipped dates do
not count toward sync totals. Today's date, explicit ranges, first sync and
migration still fail on rejection. Queued explicit dates keep this behavior
when an automatic run picks them up. Restore complete local logs and run
`straude push --date YYYY-MM-DD` to retry a skipped date. Unpartitioned
legacy submissions cannot add a second copy after a date has switched to
per-agent accounting.

Automatic catch-up begins at the oldest date the server accepts after a long
absence, with an explicit notice about expired dates. Each submitted date gets
its own outcome, including expired outbox dates, so valid work can settle.

An oversized day stays pending until a replacement covers every saved agent's
token total or the server accepts a correction covering all saved agents.
If the day leaves the migration window, retry it with
`straude push --date YYYY-MM-DD`. The next automatic run checks migration completion again.

## Required alerts and dashboards

The submit route emits one redacted `usage_submit_request` event per request and
one `usage_submit_day` event per date. Logs contain request/protocol/CLI and
collector versions, pricing mode, status, retry count, and stage duration. They
exclude tokens, costs, paths, hostnames, auth data, collector stderr, and raw
usage.

Configure these production alerts before production deployment:

- Page on any invariant or transaction failure. Group by stable error code and
  release fingerprint so one defect creates one incident.
- Page when submit `5xx` exceeds 5% with at least five requests in ten minutes.
- Warn when unresolved partial outcomes reach 0.1%, or when any external
  operation exceeds its documented deadline.
- Track pricing failures, collector duration, submit duration, dashboard
  degradation, identity conflicts, and authentication failures separately.
  A dashboard failure does not make an already committed sync fail.

The release gate is warm three-day sync p95 below five seconds excluding login,
submit p95 below two seconds, unresolved partials below 0.1%, zero invariant
failures, and no operation running past its deadline. Compare performance
changes on the same runner class using `benchmark` and `benchmark:collector`;
accuracy fixtures must pass regardless of latency.

The frozen-lock CI gate and the `ccusage compatibility` canary serve different
purposes. CI proves the release graph in `bun.lock`; the weekly/manual canary
installs `ccusage@latest` in isolation and passes a new major through the same
production parser and accounting gates. Schema drift, zero-priced Claude/Codex
usage, or a collector run beyond 60 seconds fails clearly. A canary failure does not alter
already-installed CLIs or download collector code at runtime.

## Historical repair

Only a service-role database session may call the repair functions. Start a
batch once, store its UUID, then call the runner repeatedly with a bounded
limit until its result reports completion:

```sql
select public.start_usage_repair_batch('protocol v2 historical repair');
select public.run_usage_repair_batch('<batch-uuid>', 500);
```

Each merge and aggregate change records full before/after rows in
`usage_corrections_ledger`. Historical discovery requires a shared normalized
hostname and at least two matching days with no divergent overlap. It compares
stored device and per-agent usage, including prices, models and agent collector
metadata. Automatic merges respect keep-separate decisions across both groups.
Review remaining proof candidates for changed aliases or separation decisions.

Verify after the final batch:

```sql
select count(*)
from public.usage_device_reconciliation_candidates
where status = 'proof_merge';

select status, count(*)
from public.usage_device_reconciliation_candidates
group by status
order by status;

select count(*)
from public.usage_corrections_ledger
where batch_id = '<batch-uuid>';
```

If verification fails, roll back the completed batch:

```sql
select public.rollback_usage_repair_batch('<batch-uuid>');
```

Rollback checks the recorded rows before restoring them. If a sync is in
progress and the profile lock is busy, retry after the sync finishes. A conflict
or missing evidence leaves the batch unchanged. Compare the reported ledger
entry with the live row and investigate subsequent edits or syncs before
planning a correction. Older batches with only a decision string instead of a
complete decision row lack the evidence required for rollback. Do not force a restore over newer data.

Do not edit ledger rows or manually merge candidates. Use `straude devices
merge <candidate>` or `straude devices keep-separate <candidate>` for ambiguous
user-owned decisions. Merge is rejected when overlapping snapshots differ; use
`keep-separate` to preserve both devices without redirecting their future syncs.

## Audit closure

Keep the audit open until production has met all correctness, latency, and
error-rate targets for 30 consecutive days. Preserve the release tarball,
digest, source-map artifact, integration output, benchmark JSON, rollout
metrics, and repair/rollback evidence with the closure record.
