# Product judgment

Load when a change affects the job, default, audience, data interpretation or consequence of an action. [Design principles](../../design-principles/SKILL.md) owns Oscar's accepted P1–P5. Read it first and follow its evidence links for the relevant exception.

1. Pick a concrete builder, day and viewer. Name the task that currently fails or costs an extra step. Trace the displayed value or action to its source.
2. Separate facts from assumptions. If the trade-off turns on a number, follow [project-goals](../../project-goals/SKILL.md) to the definition and denominator. A shipped button proves availability. It does not prove anyone used it.
3. Compare the smallest change and the credible alternative against the same task. Check who gains access, what the viewer can infer, what survives a failure and what can be reversed.
4. Give a recommendation, the deciding `design-principles/Pn`, its strongest cost and what new evidence would change the answer. Keep unresolved policy choices in [coverage gaps](coverage-gaps.md).

For example, compare opening Usage after a sync with immediately opening the latest post. Check the case where the receipt has no post URL before recommending either path. See [the shipped handoff](../exemplars/pr-first-sync.md).
