---
name: design-principles
description: Choose between Straude designs when sync recovery, who can see a build, the meaning of spend or rank, social scope, or reuse across CLI and web pull in different directions.
---

# Which design fits Straude?

Start with one builder, one day and the person looking at it. Respect the request and documented contracts first. These five principles were accepted by Oscar on Dec 29, 2026. Give a pick, cite the deciding P number, state the strongest cost and say what would flip it. For a numerical claim use [project-goals](../project-goals/SKILL.md).

## P1

**Name only what the records prove.** Dollars estimate API value. A device count cannot tell you how many sessions someone ran. Personal totals include imports, while public ranks require verified days. A missing day differs from a recorded zero.

For a project trend, show estimated value per logged day. Switch to value per deployment only if releases are independently identified and usage can be attributed to them. [Evidence and exceptions](references/evidence.md#p1)

## P2

**Recover a whole day from its source, even when a trusted correction lowers the total.** Keep pending work across crashes. Retry unsettled dates without counting a replay twice. Automatic catch-up can warn and skip a smaller historical reading. An explicit retry must expose rejection.

For a “resume on another laptop” feature, ask the original installation to finish its queue. Allow transfer only if the new machine can prove source identity, coverage and replay safety. [Evidence and exceptions](references/evidence.md#p2)

## P3

**Check the audience for this action, now.** A follow, an invitation and a profile badge grant different rights. Keep work-only usage out of community tables. Enforce the boundary at the server and storage paths even if the UI hides the button.

For a private build preview in a notification, link back to an authorized read. Include detail only where access can be rechecked after removal. [Evidence and exceptions](references/evidence.md#p3)

## P4

**Let a synced build carry the conversation.** The personal sync already creates a post for its audience. Keep extra participation optional. Prefer a reason to return to real work over a separate submission and moderation queue.

For a team demo day, let people nominate an eligible build. Consider a separate intake only if the intended participants routinely ship work that cannot appear there. [Evidence and exceptions](references/evidence.md#p4)

## P5

**Share what must agree and isolate what can fail separately.** Reuse a calculation or a control across views. Leave each caller in charge of selection, permissions and loading. A little duplication is cheaper than coupling different audiences.

For a new Usage download, reuse the screen’s aggregation with the same filters. Split it if exports need a different authorized population or accounting period. [Evidence and exceptions](references/evidence.md#p5)

## Open questions

P1–P5 were accepted by Oscar on Dec 29, 2026. Narrower edge-case questions (which new sharing surfaces deserve a place, and where automatic recovery should stop) remain tracked in [Oscar’s review queue](../OPEN_QUESTIONS.md#phase-1).
