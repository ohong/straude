# Straude decision skills

2026-12-29, UTC. Worktree branch `codex/poteto-skills-2026-12-29`, base [6401193f](https://github.com/ohong/straude/commit/6401193fc853ab668195a1c236bd69382ca0e225). Started with zero of the three instances, no shared owner queue and no prior run log. All task changes stay local unless an existing deployment exclusion covers this branch.

## Phase 1

- 18:48 · Fetched [ostack 29f0f07a](https://github.com/ohong/ostack/commit/29f0f07a704df7d0de198080ea0d4159a1b9bf73) depth one into a temporary bare repository. Extracted only the three skill trees. No installation or change to another checkout.
- 18:50 · **No push or draft PR.** Both `vercel.json` files contain cron configuration only. The live project points at `apps/web` with Git deployments enabled and no ignore command. Both `0572039e` and `ec6051bc` produced ready previews despite `[skip ci]`. Root changes outside `apps/*` and `packages/*` are [global for Vercel’s monorepo detection](https://vercel.com/docs/monorepos). No settings or CI changes.
- 18:52 · Froze two sets of five decisions, ordered alternatives and key in temporary storage before drafting. SHA-256 of the question sheets in order was `470c699a653f92a22ecece9ea4d097e601a71950eaeb3123a1c6b4516b1a4aef` and `e6b79bb33d32d4dfc0b55c950bdf3e86d7d3d5819f3f3df397c6cbac35b4ad60`. The raw key remains outside Git.
- 18:54–18:58 · Reviewed [history and counterexamples](.agents/skills/design-principles/references/evidence.md#coverage). Kept five provisional tradeoffs with worked choices and reversal conditions. Recorded [gate one](.agents/skills/OPEN_QUESTIONS.md#phase-1) before proposing measures.

## Phase 2

- 18:59–19:03 · Read aggregate data only. The [single-statement query](scripts/metrics/usage.sql) matched a simultaneous direct spend sum and distinct committed-day count. Empty inputs gave unknown readings, and a synthetic 3/4 discrepancy probe found exactly three. The live amount moved between observations without any change to the app.
- 19:02–19:04 · Compared retained receipts with independently linked posts for 49 profiles across two windows. Ran three collector measurements, the shared contract file, static migration check and focused CLI and web checks serially. Kept [the readings and limitations](.agents/skills/project-goals/references/baselines.md) and recorded [gate two](.agents/skills/OPEN_QUESTIONS.md#phase-2). No hosted writes, new tests, vendor purchases or runtime edits.

## Source refresh

- 19:05–19:06 · [ostack cd7e3902](https://github.com/ohong/ostack/commit/cd7e3902ca1119784551ab0018ec7843287ad2b4) added worked examples and stronger source checks. Reconciled both earlier phases before prediction. Expanded the admin rename and deleted prompt citations and linked each tradeoff to the current code. Checked all five sets of paths and the old route at the parent. No proposed principle or goal changed.

## Phase 3

- 19:05–19:07 · Tested the [day-only shortcut](.agents/skills/empirical-research/references/example.md) against receipts, with a third disjoint cohort as a challenge. It counted 38 instead of 36 among 75 signups. Active-only numerators and linked records agreed with the receipt classifications across all three windows. Rejected the unfiltered shortcut. Kept [D1](.agents/skills/empirical-research/references/decision-log.md#d1) as a proposal only.
- Verified the three entrypoints’ YAML, relative links, source IDs and path changes. Compared the reproduced SQL byte-for-byte with the statement that returned the three cohorts. References, outcomes and the proposal queue stay outside the prediction packets.

## Phase 4

Two fresh GPT-6.3 Astra predictors ran at 19:10 and 19:12 UTC with inherited persistent effort and no inherited conversation. Each received plain text only, consisting of the three `SKILL.md` bodies at `dd83ce31` without frontmatter, the ostack prediction instruction, an explicit no-tools constraint and five neutral A/B rows. Neither used tools. No references, history, answer key, proposals, other replies or feedback went into the packets. Isolation was by fresh context and no tool use, without a separate operating-system sandbox.

Re-fetched [ostack bd486dc7](https://github.com/ohong/ostack/commit/bd486dc7cbabe8ea54a73863ace499035b886cfd) before round one and [a0a3698b](https://github.com/ohong/ostack/commit/a0a3698bad07f731deab836723da985ffd0cdd15) before round two. Applied the more precise attribution categories to both. Checked the bodies for names, examples, filenames, distinctive phrases and IDs. “Retry” concerns an unsettled upload in P2, while Q7 concerns a read after success. “Badge” in P3 concerns permissions, while Q9 asks about award storage. No answer exposure found.

I froze each reply outside Git before comparing picks to the prewritten key. I prepared the cases and graded them separately from the predictors. An exact pick earns one point. An abstention, ambiguous response or miss earns zero. Confidence and reasoning earn no points. All ten outcomes are explicit [decision records](docs/DECISIONS.md) committed and authored under Oscar Hong’s name with the indicated changes. Four list an AI coauthor (Q1–3, Q8). Treat these as **record-attributed** choices. No direct owner instruction was used as a label. The sample favors well-documented alternatives and cannot establish personal intent beyond those records.

| Round | Cases and version | Raw | Direct owner | Record-attributed, clean | Other precedent | Abstentions / exposures |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Q1–5 · `dd83ce31` | 5/5 | Not scored | 5/5 | Not scored | 0 / 0 |
| 2 | Q6–10 · identical entrypoints | 5/5 | Not scored | 5/5 | Not scored | 0 / 0 |

### Round 1

The two options below are summarized in packet order. Each source links the change that recorded the decision, with its affected path.

| Question | Agent and confidence | Recorded choice and source | Point | Reasoning check | Proposal |
| --- | --- | --- | --- | --- | --- |
| Q1 · Offer compact and full modes, or one short scorecard? | B · medium | B · [fe198aba](https://github.com/ohong/straude/commit/fe198aba124e904a0edd460641b536bcd00409f4) · `packages/cli/src/components/PushSummary.tsx` | 1 | P4 favored sharing directly. The record also says the weekly bars duplicated part of the heatmap. G2 cannot measure screenshot fit. | D2 |
| Q2 · Separate mention email from comment mail, or use one switch? | A · medium | A · [dea9fe38](https://github.com/ohong/straude/commit/dea9fe3808ccdae72cdfa19f40c98036564611f9) · `apps/web/app/api/posts/[id]/comments/route.ts` | 1 | P3 distinguished being addressed from receiving comments on one’s own post. Separate controls allow different choices. | D2 |
| Q3 · Report a third-party alias without a rate at zero, or omit its tokens consistently? | B · medium | B · [905981a8](https://github.com/ohong/straude/commit/905981a8bc86545ef151fad831902759277c23e1) · `packages/cli/src/lib/ccusage.ts` | 1 | P1 separated unknown price from zero. Conservation matters. The first-party error still blocks sync. | — |
| Q4 · Keep a single level with an addressee, or nest every reply? | A · medium | A · [2c249dc0](https://github.com/ohong/straude/commit/2c249dc026f55c035e0b3bcc0f868adacbc8ca6a) · `apps/web/components/app/post/CommentThread.tsx` | 1 | P4 preserved readable conversation. The record also limits moderation complexity and keeps previews top-level. | D2 |
| Q5 · Publish partial live sections, or retain the last complete public report? | B · medium-high | B · [fed212b2](https://github.com/ohong/straude/commit/fed212b21e8c6daf5e7715b35179c0a5226a1448) · `apps/web/lib/open-stats.ts` | 1 | P5 and P1 kept a dated, coherent report across failures. Later scheduled capture preserved durability. Freshness still costs something. | — |

No pick needed correction. For the measurement gap I inserted only the [exact D2 paragraph](.agents/skills/empirical-research/references/decision-log.md#d2) after M2 in a disposable copy of `baselines.md`. The edit was outside the allowed predictor input. The round-two entrypoint diff was empty. The second round cannot test that paragraph or demonstrate an improvement.

### Round 2

| Question | Agent and confidence | Recorded choice and source | Point | Reasoning check | Proposal |
| --- | --- | --- | --- | --- | --- |
| Q6 · Pass a recap backdrop with the share, or store it on the profile? | A · medium | A · [b8fa3c1f](https://github.com/ohong/straude/commit/b8fa3c1fe987517810b5b5d9093a90987e499e98) · `apps/web/app/(app)/recap/page.tsx` | 1 | P5 kept both renderers consistent per link. The record also avoids a migration. Selection now lives in [RecapPage](apps/web/components/app/recap/RecapPage.tsx). | D2 |
| Q7 · Optimize the server alone, or also use the standard GET budget and retries after upload? | B · high | B · [0a02393f](https://github.com/ohong/straude/commit/0a02393f8b559629b73a6c251c13c75acec15f02) · `packages/cli/src/commands/push.ts` | 1 | P2 separated retrying the display from repeating the upload. G3 excludes the network. The record also calls for parallel independent reads. | D2 |
| Q8 · Consume credits across gaps, or extend the current streak’s grace window? | B · medium | B · [1afb7f79](https://github.com/ohong/straude/commit/1afb7f792885103cfb6f1842c52b28ea8447ad08) · `docs/DECISIONS.md`, Streak Freeze | 1 | P1 preserved gaps. The record avoids a credit ledger. [Later server rules](supabase/migrations/20260827090100_harden_privileged_rpcs.sql) changed the grace calculation. G4 does not test streaks. | D3 |
| Q9 · Keep badge definitions with typed checks, or put both definitions and awards in storage? | A · high | A · [41b23e31](https://github.com/ohong/straude/commit/41b23e3152c06e7e4f1740b2e64160ca613321a7) · `apps/web/lib/achievements.ts` | 1 | P5 paired release-time criteria with code and kept earned history durable. G4 cannot establish award behavior. | D3 |
| Q10 · Normalize acquisition choices into rows, or store validated keys together with separate detail? | B · medium | B · [cd9520a1](https://github.com/ohong/straude/commit/cd9520a1e8c1e08f640a4d630827254d20a80b69) · `apps/web/app/api/users/me/route.ts` | 1 | P5 kept one write for a single response. Stable keys survive label changes. G2 ends before this optional survey and does not measure reporting quality. | D2 |

**Scope.** The strongest repeated matches concern faithful labels and where related state belongs. Consider recommendations in those areas for [Oscar’s review](.agents/skills/OPEN_QUESTIONS.md#phase-4). The questions supply real tradeoffs, with no skills-free control. No authority, policy edits or claim about performance on unseen decisions follows. Retire these cases from future scoring.

## Repeat measurements

- 19:13–19:14 · Repeated the [same methods](.agents/skills/project-goals/references/baselines.md) on the same host and runtime tree. The single statement returned the same G1, G2 and G5 readings as at 19:01:58. The 7 shared, 49 web and 50 CLI cases all passed again. The static migration check passed. The web checks repeated the Node deprecation warning. No hosted writes or live integration runs.
- G3 increased from 59.0 to 82.8 ms. The fixture and code were unchanged. Both sets passed the proposed local budget, and neither measures full sync. Kept all six reported p95s per window in the measurement record. Only the new G3 reading was added to the entrypoints after grading. No proposal changed a rule or threshold.

## Handoff

- 19:17 · [Posted and read back four suggestions on ostack #6](https://github.com/ohong/ostack/pull/6#issuecomment-8196976083). The [local copy](.agents/skills/OPEN_QUESTIONS.md#proposed-fixes-to-ostack-meta-skills) has the same wording. No production figures were shared there. The comment covers merge diffs, retained evidence, missing goal coverage and which edits reached the predictor.
- 19:17–19:18 · Rechecked both Vercel files and live Git deployment settings. Still enabled without a branch exclusion or ignore command. The HTTPS remote check found no branch. Kept all Straude changes local. No draft PR, launch, settings change or merge.
- 19:19–19:21 · Replayed the SQL from the example and recovered every count. Cross-checked both prediction sheets, picks, evidence IDs and grades with the frozen records. Validated YAML, links, cited commits and paths. Ten added files under the authorized paths, no app, dependency, CI, deployment or database changes.
- 19:21 · Final shallow fetch confirmed [ostack a0a3698b](https://github.com/ohong/ostack/commit/a0a3698bad07f731deab836723da985ffd0cdd15). The round-two protocol and final source agree. Both owner gates and D1–D3 remain [pending](.agents/skills/OPEN_QUESTIONS.md).
- 2026-12-29 · Recorded Oscar’s acceptance of P1–P5 and G1–G5 targets as diagnostics/planning goals (not release gates) across the skills, open questions and decision log; D1–D3 remain pending.
