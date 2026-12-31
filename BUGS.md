# Historical bug replay

CI caught **189 of 285 replayable bugs** before the run stopped, up from
74 at baseline. That is a confirmed minimum of 66.3%. **The 90% goal was
missed.** Even if all 40 unfinished cases failed for the right reason,
the total would be 229/285 (80.4%). The blind holdout gained one detection.

| Completed pairs | Before | After | Newly caught | Lost | Still missed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development | 35/185 (18.9%) | 149/185 (80.5%) | 114 | 0 | 36 |
| Independent holdout | 39/60 (65.0%) | 40/60 (66.7%) | 1 | 0 | 20 |
| Combined | 74/245 (30.2%) | 189/245 (77.1%) | 115 | 0 | 56 |

I ran likely detections first. **The 245 completed pairs are biased toward
catches.** Do not extrapolate the 77.1% result to all cases. The full
development baseline was 35/225 (15.6%). The final pass confirmed at least
149/225 (66.2%). The combined baseline was 74/285 (26.0%). All 40 unfinished
cases had passed baseline CI. The run stopped during case 185. It received
no score, and 39 more cases were never started on the final version.

A catch requires a source reversal to make `bun run ci` fail for the original
reason. Green and unrelated red runs both count as misses. The 15 exclusions
remain in the inventory. Across all 300 sampled symptoms, 189 detections are confirmed (63.0%).
One fix can address several symptoms. The 225 development cases produce
225 distinct sets of modified source files and contents. These counts measure
symptoms, which can share a root cause.

## What changed the result

The [development inventory](scripts/bug-replay/development.tsv) records each
fix ID and symptom ordinal, group, available outcomes, elapsed seconds and
failure evidence or an exclusion reason. No check reads the inventory or reversal recipes.

| Development group | Replayable | Before | Confirmed after | Green after | Unfinished |
| --- | ---: | ---: | ---: | ---: | ---: |
| Data shape, paging and freshness | 42 | 9 | 33 | 2 | 7 |
| Saving data and recovery | 39 | 5 | 28 | 9 | 2 |
| Navigation and UI | 39 | 2 | 17 | 5 | 17 |
| Identity, access and consent | 36 | 3 | 31 | 4 | 1 |
| Dates, models and totals | 30 | 9 | 23 | 3 | 4 |
| Configuration and collection | 24 | 7 | 15 | 6 | 3 |
| Communication and presentation | 15 | 0 | 2 | 7 | 6 |

The baseline missed 190 development cases. The largest groups were layout
(19), error handling (18), tooling (17), visibility (17) and data preservation
(15). Layout and guidance often needed a visual or editorial judgment.
I prioritized shared failure modes with an observable result in the existing
gate. The checks are grouped by behavior, so one assertion can catch several
reversals. The replay counts each reversal at most once. I did not pin CSS class names, page copy or exact source locations.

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

The largest confirmed development misses were guidance (6), tooling (6), errors (6), identity (3).
The wrap-up request ended the run before another check cycle. No guard
changed after the blind comparison. No score extrapolates to unsampled history.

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

At baseline, 188 development cases passed and two failed unrelated CLI
timing assertions (85 and 86). Case 85 gained credit when a busy post
crowded out another post's comment preview in the new check. Case 86 passed
the final run. Of the 114 development gains, 113 had passed at baseline.
No unrelated red received credit. No timing failure was retried.

Four earlier source ports introduced invalid static failures. An obsolete
SDK option affected case 99, a redundant mutable binding affected 150 and
unused variables affected 186 and 197. All four corrected variants passed
the baseline. The four invalid attempts (7.56 s) were excluded.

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
times under different load, were 9.25 s and 15.67 s. Main at `ea9101ee`
also passed all nine tasks with the frozen checks overlaid (7.75 s, three cached tasks).
The workspace UI comparison passed through `4cc4af15`. The full integration
run on that newer revision was cancelled before it started.
The scored tree stays on the original pin so the production inputs match.

Development CI wall times summed to 1,693.35 s for all 225 baseline
runs and 1,082.80 s for 185 completed final runs. The baseline retained
43 earlier results (479.64 s) and added 182 (1,213.71 s). The saved
baseline used Bun 1.5.0 and Node 26.15.0 for cases 61–94 except 70.
The other runs used Bun 1.3.3 and Node 26.5.0. The 182 cases from this
session went from 20 detections to at least 116. The 43 carried over
went from 15 to 33. Blind replays took 336.78 s and 467.54 s.
Failures can stop CI early. Mutation totals do not measure CI overhead.

## Reproduce the development score

The [recipes](scripts/bug-replay/cases.mjs) reverse source only. The
[runner](scripts/replay-bugs.mjs) operates on a disposable archive, restores
each source file and refuses to overwrite results. From the repository root,
use a fresh archive for each arm. For a focused replay replace the case list
with specific development numbers. The commands below include the 40
unfinished cases. Their final outcomes are unknown.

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

Inspect the failing assertions in each log before assigning credit. I used
fresh controls and one full-gate worker for the final development pass.
I ran likely new catches first. The holdout requires its independent
custodian and sealed manifest.

The eight requested PR diffs yielded 422 protected paths. GitHub returned
HTTP 406 for #249, so I verified its 325-file diff locally against its branch
tip. No changed path overlaps #249–#256. The study continues the existing
draft branch. No merge, production deployment or database change is included.
