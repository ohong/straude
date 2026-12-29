# Decision log

These proposals have no standing until Oscar approves the exact text. Keep the dated disposition, location, revision and verification beside each proposal, including amendments or refusals. Test the triggering case and its strongest exception before closing it. Use disposable copies for unattended replays.

## Accepted baseline review

**2026-12-29 · Resolved · [P1–P5](../../design-principles/SKILL.md) and [G1–G5](../../project-goals/SKILL.md).** Oscar reviewed and accepted the five design principles and the project-goal targets as diagnostics/planning goals only, not release gates. Nothing should block a merge or deploy on these numbers. Recorded in [design-principles/SKILL.md](../../design-principles/SKILL.md), [project-goals/SKILL.md](../../project-goals/SKILL.md), [baselines.md](../../project-goals/references/baselines.md) and [OPEN_QUESTIONS.md](../../OPEN_QUESTIONS.md). D1–D3 below remain pending.

## D1

**2026-12-29 · Pending · [G2](../../project-goals/SKILL.md).** The [signup comparison](example.md) caught two discrepancies. The current goal measures a retained receipt. It cannot decide whether a change helped someone see their first post.

**Proposed addition to [project-goals/references/baselines.md, M2](../../project-goals/references/baselines.md#m2).** “For claims about seeing the first post, report the share of observable new profiles that reach their own confirmed post within 24 hours. Keep profiles with no view in that denominator. Report consent and coverage separately from the retained receipt rate. Without linked view evidence, mark the claim unknown.”

**Effect and limit.** This would stop a sync count from standing in for a successful view. It would require a reliable consented observation of the destination and a defined eligible cohort. A headless CLI sync can succeed without a visit. Keep G2 for storage claims. No tracking change is proposed here.

**Fallback and disposition.** Continue reporting retained receipts. If later withdrawn, remove just the added criterion and retain historical readings. Oscar’s response and application are pending.

## D2

**2026-12-29 · Pending · [G2](../../project-goals/SKILL.md).** The first replay matched all five picks, yet Q1, Q2 and Q4 fell outside the signup measure. [D1](#d1) covers the first view. It still cannot answer whether someone can share a result, mute mail or follow a reply.

**Proposed addition to [project-goals/references/baselines.md, M2](../../project-goals/references/baselines.md#m2).** “For a task after sync, name the action, audience and success condition. Compare completions over the same attempted tasks before and after, counting missing output and timeouts. Keep this result separate from the first receipt rate.”

**Effect and limit.** [fe198aba](https://github.com/ohong/straude/commit/fe198aba124e904a0edd460641b536bcd00409f4) changed `packages/cli/src/components/PushSummary.tsx` so the result would fit a screenshot. Compare the number of agreed terminal sizes that show the required fields in one capture. Even a clean sweep would leave willingness to share unknown. For a server receipt change, keep the original cohort test. An unauthorized disclosure still blocks acceptance regardless of completions.

**Fallback and disposition.** Keep downstream claims unknown without direct evidence. Oscar’s response and application are pending. Withdraw only the proposed paragraph if reversed. The proposed change concerns a measurement note outside the prediction packet. No choice was wrong, so the second predictor gets the same entrypoints.

## D3

**2026-12-29 · Pending · [G4](../../project-goals/SKILL.md).** In Q8 and Q9 the second predictor suggested the shared contract checks as the nearest guardrail for streaks and badges. It hedged the streak claim. Neither behavior appears in the [seven selected checks](../../../../packages/shared/__tests__/protocol-invariants.test.ts).

**Proposed addition to [project-goals/SKILL.md](../../project-goals/SKILL.md), after the goal table.** “Cite G4 only if a named protocol or model check could catch the failure. If no goal covers the decision, say which user outcome is missing and give the smallest observation that would settle it.”

**Effect and limit.** Compare a gap in the middle of a streak with a late latest day in the [streak function](../../../../supabase/migrations/20260827090100_harden_privileged_rpcs.sql). Compare a threshold crossing with a repeated award for the [badge catalog](../../../../apps/web/lib/achievements.ts). These are suggested probes, unmeasured here. For a malformed submission, [2344f108](https://github.com/ohong/straude/commit/2344f1080a832a14d8bfe053924c3e3fbb561e2e) · `packages/shared/__tests__/protocol-invariants.test.ts` really does cover conservation, so keep G4.

**Fallback and disposition.** No new suite or gate. Until approval, use the existing instruction to flag an uncovered task. Remove only this clarification if reversed. Oscar’s response and application are pending.
