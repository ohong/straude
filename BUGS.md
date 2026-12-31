# Historical bug replay

The frozen checks retained all 35 development detections and caught at least
114 more. The independent holdout gained one detection. The remaining
development replays are still running.

| Matched cases | Before | After | Newly caught | Lost | Misses after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development | 35/225 (15.6%) | ≥149/225 | ≥114 | 0 | ≤76 |
| Independent holdout | 39/60 (65.0%) | 40/60 (66.7%) | 1 | 0 | 20 |

A catch requires a source reversal to make `bun run ci` fail for the original
reason. Green and unrelated red runs both count as misses. The 15 exclusions
remain in the inventory. Counting every exclusion as a miss gives 74/300 (24.7%) at baseline.
The unit is a symptom. One fix can address several symptoms, so these are
descriptive results on this sample.

## What changed the result

The [development inventory](scripts/bug-replay/development.tsv) records the
fix and symptom ordinal, group, the baseline, wall seconds and the failing
check or exclusion reason. No check reads the inventory or reversal recipes.

The baseline missed 190 development cases. The largest groups were layout
(19), error handling (18), tooling (17), visibility (17) and data preservation
(15). Layout and guidance often needed a visual or editorial judgment.
I prioritized shared failure modes with an observable result in the existing
gate. I did not pin CSS class names, page copy or exact source locations.

- The web checks exercise real handlers and components with controlled data.
  They cover account access, consent changes while the SDK loads, pagination
  with ties and short pages, failed reads and writes, image handling, activity
  cards, keyboard navigation and local day boundaries.
- Configuration checks exercise hosted and local policies and verify that
  scheduled paths resolve. The SQL checks inspect definitions across migrations,
  including profile provisioning, access grants, receipt handling and token
  preservation. They are structural checks. They cannot establish runtime
  Postgres behavior or detect every equivalent SQL rewrite.
- The checks use existing Vitest jobs. Many faults were valid typed programs
  with incorrect observable behavior. Neither the app nor the CLI changed.
  No new job, database, dependency, retry, skip or timeout was added.

No new guard exposed a confirmed live bug on pinned main or the newer main
control. Case 170 remains a known gap. The DELETE limit described in its
issue never landed on main, so no corresponding source reversal was possible.

## How the sample was fixed

The saved study used 858 commits (711 non-merge), 43 issues and incident notes
through `031872ad1743c2e08ae945d60a9413c0723de594`. The March signup incident
is included. The April schema drift depended on the state of a linked database.
Changing repository source alone cannot reproduce it.

The 464 distinct candidate IDs cover 289 commits. Hash
`<full pinned SHA>/<seven-character fix SHA>-<one-based symptom ordinal>`
with SHA-256 and take the lowest 300. Sort those by newest first-parent
landing, then topological order and ordinal. The newest 60 are the holdout.
I recomputed the selection and order and verified all 300 IDs. The split
falls within one large change. Some development and holdout symptoms share
a commit. [Unsampled candidates](scripts/bug-replay/unsampled.tsv) and
[screening decisions](scripts/bug-replay/screened-out.tsv) are retained.

Review returned four of 19 proposed exclusions to the sample. They cover the
initial settings error (107), an ICO-only fallback (140), corrections spanning
providers (177) and duplicate sharing controls (236). The original IDs stay
fixed even where the source fix landed elsewhere. The settings fix landed in
`f5c8d22`, the timezone-aware streak SQL (284) in `0e82786` and the batch
streak search path (299) in `4130c1b`. Each remaining exclusion has its own
reason. No substitute was drawn.

### Blind comparison

[Only the 60 IDs](scripts/bug-replay/holdout.txt) are in this checkout.
The original host scored 43/60 (71.7%) using 12 direct reversals and 48 ports.
Its sealed manifest was unavailable after the host transfer. Its SHA-256 was
`d5651049f0a90bffa0fca75aff16cfb542aa8b6fd75d54511c596e9a49eeafca`.

An independent scorer reconstructed the same ordered IDs, inferring the
ordinal mapping for multi-fix commits. It sealed 25 direct reversals and 35
ports before scoring either arm. The new manifest SHA-256 is
`142ea281d62425f42a5d97366e181e78a6b1cf3d980e3cae1a3634e80c700703`.
Only this matched pair measures transfer. The custodian verified the
manifest, runner and unchanged production files. Individual patches and
results stayed private. One reversal may already be mitigated elsewhere.
It stays in the denominator.

The matched holdout moved from 39/60 to 40/60 (+1.7 percentage points).
All 39 previous detections retained the same failure signatures. Just one of
the 21 baseline misses turned into a verified detection. Twenty stayed green,
with no unrelated failures or exclusions. The scorer verified 122 control and
mutation log hashes and all 120 restorations. This is limited evidence that
the new checks generalize.

## False alarms and historical checks

I checked the 100 most recent first-parent PR merges through `ea9101ee`
against the merged PR list. [The comparison](scripts/bug-replay/merged.tsv)
records each merge, its first-parent result and newly failing assertions.
For [17 groups](scripts/bug-replay/history-inputs.tsv) I applied historical
source inputs to the pinned harness and compared the new checks on both
sides of each merge. The group file records the Vitest targets, test name
filters and input paths. A dash means all tests in that target. To reproduce
a group, copy its historical inputs over a fresh frozen archive, then run
`bun run test <target> -t <pattern>` from `apps/web`. Omit `-t` for a dash.
Compare the failed assertion names with those from the first parent.

Identical blob sets shared results, giving 192 distinct group snapshots.
The migration comparison replaced the entire migration directory at each
revision. I rebuilt shared packages when their inputs changed. The harness
kept dependencies pinned. If a non-SQL module did not exist yet, its
pinned version remained available.

Of those 100 merges, 27 passed every group. The other 73 were red on
at least one modern expectation, often before a feature or fix existed. Only
two merges showed new failures relative to their parents in this harness.

- `81b5f50b` (#133) showed three analytics failures. The older implementation
  accepted capture without consent and initialized the browser SDK despite
  withdrawal during loading. Later changes include `6c999dad` and `0a160a3b`.
- `f277f07c` (#147) exposed a failed settings save without recovery and repeated
  the first page of a tied leaderboard. Later fixes include `029de26f` and
  `362fed0e`.

Two more changes landed during scoring. I included #250 and #259 through
`4cc4af15` as two additional rows. Only the workspace UI inputs changed
across the 17 groups. Both additional comparisons passed. The most recent
100 in the table therefore contain 29 fully green and 71 red projections.

The `missing-input-groups` column flags groups outside the migration sweep
where at least one pinned input was absent on either side. I verified the
source blob sets against Git. Of the latest 100 comparisons, 24 had all
selected inputs and all 24 passed. Of 76 incomplete comparisons, five passed
and 71 were red. Both merges with newly failing assertions introduced files
that the harness supplied from the pin for the parent. The failures expose
old defects, but the parent comparison cannot establish when each began.

I found no confirmed rejection of a good change in these comparisons.
The replay used selected historical inputs in a fixed harness. I did not
run 100 complete historical builds. The comparison cannot rule out false
alarms from historical dependencies, missing modules or a failing expectation
that masked a second failure. During development I restored missing
historical imports for the comparison, tested analytics
through its public entry point, narrowed SQL checks to applicable reads and
removed a fallback pagination check already covered by the existing suite.

The development baseline recorded 35 attributable failures, 188 green runs
and two unrelated CLI timing failures (85 and 86). Four source edits
introduced unrelated static errors in cases 99, 150, 186 and 197.
Their revised ports passed baseline CI. The invalid edits received no credit.

## Timing and controls

The score uses the repository's `bun run ci` command. It runs the migration
check plus Turbo's knip, CI lint, typecheck and test tasks. The frozen checks
are at `e5f84d70d1d880c1161a8f96227364f37f73cea3`. All nine tasks passed in
every paired timing run on the same Mac with Bun 1.3.3 and Node 26.5.0.

| Wall seconds | Pinned main | Frozen checks | Change |
| --- | ---: | ---: | ---: |
| Clean archives, zero cached tasks | 14.87 | 12.55 | −15.6% |
| Warm pair 1 | 7.12 | 7.75 | |
| Warm pair 2 | 7.05 | 6.47 | |
| Warm pair 3 | 6.97 | 6.71 | |
| Warm median, four cached tasks | 7.05 | 6.71 | −4.8% |

Both measurements fall within the 10% budget. The warm pairs alternated
order. Machine load varied. These local times do not establish a speedup or
predict hosted CI. The independent scorer's controls, taken at different
times under different load, were 9.25 s and 15.67 s. The newer main
`ea9101ee0385e16e194d87141faef6b8f5e72827` also passed all nine tasks with the
frozen checks overlaid (7.75 s, three cached tasks). The scored tree stays
on its original pin so the production inputs match.

The development baseline took 1,693.35 s across the 225 valid recipes.
This preserves 43 previous results (479.64 s) and adds 182 on this machine
(1,213.71 s). The matched blind runs took 336.78 s and 467.54 s.

## Reproduce the development score

The [recipes](scripts/bug-replay/cases.mjs) reverse source only. The
[runner](scripts/replay-bugs.mjs) operates on a disposable archive, restores
each source file and refuses to overwrite results. From the repository root,
use a fresh archive for each arm. For a focused replay replace the case list
with specific development numbers.

```sh
set -eu
for phase in baseline after; do
  ref=031872ad1743c2e08ae945d60a9413c0723de594
  if [ "$phase" = after ]; then ref=e5f84d70d1d880c1161a8f96227364f37f73cea3; fi
  export R="$(mktemp -d /tmp/straude-replay.XXXXXX)"
  mkdir "$R/lab" "$R/logs" "$R/results"
  git archive "$ref" | tar -x -C "$R/lab"
  (cd "$R/lab" && bun install --frozen-lockfile && bun run ci)
  awk -F '\t' 'NR > 1 && $5 != "excluded" {print $1}' scripts/bug-replay/development.tsv |
    xargs -n 1 bun scripts/replay-bugs.mjs "$phase"
  printf '%s logs and results in %s\n' "$phase" "$R"
done
```

Inspect the failing assertions in each log before assigning credit. The
scorer used fresh controls and a single full-gate worker. The development
pass prioritized likely new catches. The holdout requires its independent
custodian and sealed manifest.

The eight requested PR diffs yielded 422 protected paths. GitHub returned
HTTP 406 for #249, so I verified its 325-file diff locally against its branch
tip. No changed path overlaps #249–#256. The study continues the existing
draft branch. No merge, production deployment or database change is included.
