---
name: empirical-research
description: Decide whether to build a Straude feature, revise a sync or sharing flow, change a metric, or add a dependency before committing to implementation.
---

# Should Straude build this?

For a new proposal, name the affected builder, what happens today and the least expensive alternative, including doing nothing. Skip the full investigation for a lookup or routine edit.

1. Cite the [principle](../design-principles/SKILL.md) by P number and the strongest conflict. Locate the [goal](../project-goals/SKILL.md) by G number. State the smallest useful gain, what must hold steady and a result that would stop the idea. If a goal misses the user’s actual task, say so.
2. Pick one short comparison and one countercheck. Use the [dated methods](../project-goals/references/baselines.md) on identical inputs. Record the actual version, denominator, failures and skips. Label inaccessible results unknown. Never move real accounts, publish, spend or install a new dependency to answer a research question without authority.

| Claim | Try to rule it out | Try to overturn that result |
| --- | --- | --- |
| Setup or sharing helps | Trace G2 from signup to receipt. Compare affected accounts inside the query. | Include abandonment, a deleted profile and a viewer who just lost access. A receipt cannot prove a page was seen. |
| Sync gets faster | Run M3 against the same lockfile and fixtures. Protect G4 and G5. | Try a pending retry and a second device. Check totals before crediting any speedup. |
| A package or rewrite is needed | Find the shipped version in the workspace and lockfile. Reproduce the gap against the smallest existing path. | Check the built caller, a supported older client or the cause of an earlier reversal with `git show SHA -- PATH`. |

3. Give one verdict. **Adopt** a tested gain that clears the constraints. **Adapt** only to a narrower version you tested. **Reject** a disproved benefit or a broken requirement. **Ask Oscar** when a material unknown, conflicting priority or permission decides the call. Include baseline → result, proof, strongest objection, confidence and what would reverse it. A recommendation grants no authority to ship.

See the [worked comparison](references/example.md). After a correction or a gap, propose exact wording in the [decision log](references/decision-log.md). Unattended, link it in [open questions](../OPEN_QUESTIONS.md) and continue independent work. After explicit approval, edit only the agreed rule, retest the original and contrary cases, then log the source, revision and result.
