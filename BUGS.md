# Historical bug replay

Work in progress. The pinned main revision is `031872ad1743c2e08ae945d60a9413c0723de594`.

| Sample | Completed | Caught | Green | Unrelated red | Excluded | Unfinished |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Development | 98 of 240 | 24 (24.5% of completed) | 71 | 3 | 15 | 127 |
| Blind holdout | 60 of 60 | 43 (71.7%) | 17 | 0 reported | 0 | 0 |

These are baseline results only. The first new checks cover deployment settings,
account boundaries, pagination and database migration contracts.

## Evidence

- [Development inventory](scripts/bug-replay/development.tsv) lists all 240 cases, symptoms, provisional groups, status, seconds and failure evidence or exclusion reasons. The first seven characters of each ID identify the original fix candidate. The suffix numbers its symptoms from one.
- [Holdout IDs](scripts/bug-replay/holdout.txt) lists cases 1–60 in order. Only IDs are included. The original custodian ran the sealed reversals against unchanged tests, with 12 direct and 48 ported reversals. The sealed manifest SHA-256 is `d5651049f0a90bffa0fca75aff16cfb542aa8b6fd75d54511c596e9a49eeafca`. Preserve that set outside the development checkout. The IDs alone cannot reproduce its patches. If the custodian cannot recover the same set, report any replacement as a different experiment.
- [Other candidates](scripts/bug-replay/unsampled.tsv) records the remaining 164 symptoms. [Screening notes](scripts/bug-replay/screened-out.tsv) include separate test-only, retired workflow and dependency changes from the recent history review.
- [Source reversals](scripts/bug-replay/cases.mjs) and the [runner](scripts/replay-bugs.mjs) cover the development sample only. The replacements describe how to introduce a fault. They are never used as assertions or added to CI.

The inventory drew on 858 commits (711 non-merge), 43 issues and the incident
notes. The March signup incident is represented. The April production schema
drift involved a linked database state that source changes alone cannot recreate.
The 464 candidates count separate symptoms, including several fixed together.
Sort by the SHA-256 of `<full base SHA>/<seven-character fix SHA>-<ordinal>`
and take the lowest 300. Order these by newest first-parent landing on main,
then topological history order and symptom ordinal. The newest 60 form the
holdout. The split falls within one large change, so it separates symptoms but
does not guarantee disjoint commits. Keep this draw fixed.

## Review of the original sample

The IDs preserve the draw even when a commit described the change but did
not contain the source fix. The initial settings error state (107) landed in
`f5c8d22`, the timezone-aware streak SQL (284) in `0e82786`, and the batch
streak search path (299) in `4130c1b`. Their current ports target the server
settings view and the later RPC definitions.

Four of 19 proposed exclusions have current equivalents. In addition to
107, these are the missing fallback on ICO-only sites (140), authorizing
mixed-source legacy corrections (177), and duplicate share controls on post
detail (236). The inventory explains each of the 15 remaining exclusions.
The digest and native collector were removed in `7c880ca` and `265cb01`.
The v2 CLI dropped previous-cost messaging in `60fd5e2`. Case 170 has
no landed DELETE limit to reverse. No replacement cases were drawn.

## Run record

Each completed case ran `bun run ci` once on an isolated copy. The gate runs the
migration check and Turbo's knip, lint, typecheck and test tasks. The unmodified
controls passed all nine tasks. No database, hosted job or new service was used.

| Local measurements | Clean control | Warm control | Completed mutation wall time |
| --- | ---: | ---: | ---: |
| Bun 1.5.0, Node 26.15.0, cases 61–94 except 70 | 16.55 s | 8.33 s | 407.35 s |
| Bun 1.3.3, Node 26.5.0, cases 143–153 | 9.14 s | Unmeasured | 73.58 s |

The original 44 development runs took 480.93 s. On the new host the clean
control passed in 9.43 s and the next 54 runs took 368.54 s. The holdout custodian
reported 579.972 s of Turbo time, a different timing measure. Compare before and
after on one host under matching conditions. Do not use the two rows as a speedup.

Cases 85 and 86 failed unrelated CLI timing assertions. Case 150 triggered
`prefer-const` after removing a query reassignment. All three count as misses.
The corrected recipe also changes the resulting constant binding.
Cases 95 and 154 now have complete runs from a fresh archive. The 127
unfinished cases receive no credit.

## Resume on a fresh archive

Discard any interrupted archive as a source of results. From the repository
root, use a new scratch directory. The runner defaults to the unfinished
development cases, one CI invocation at a time. It refuses to overwrite logs.
Keep logs outside Git and verify the reason for every red before scoring.

```sh
export R="$(mktemp -d /tmp/straude-replay.XXXXXX)"
mkdir "$R/lab" "$R/logs" "$R/results"
git archive 031872ad1743c2e08ae945d60a9413c0723de594 | tar -x -C "$R/lab"
(cd "$R/lab" && bun install --frozen-lockfile)
bun scripts/replay-bugs.mjs baseline
```

For selected cases, append their numbers to the command. Use `after` with
explicit case numbers in a separate archive of the candidate revision once
checks are frozen. Preserve today's tests and port moved source deliberately.
The runner records exit status and time. Inspect the logs before updating the
inventory. Never count an unrelated failure, retry a failure to improve the
score, skip tests or widen timeouts.

The eight PR diff checks yielded 422 protected paths. GitHub returned HTTP
406 on the 325-file diff for #249, so its verified branch tip was diffed
locally. The original holdout manifest was unavailable on the new machine.
A separate custodian froze a new set on the same 60 IDs (25 direct reversals,
35 ports). Its SHA-256 is `142ea281d62425f42a5d97366e181e78a6b1cf3d980e3cae1a3634e80c700703`.
Report this pair separately from the original run.
