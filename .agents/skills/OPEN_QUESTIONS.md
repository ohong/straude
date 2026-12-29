# Decisions for Oscar

Unattended review opened 2026-12-29. Each row is pending. The assumptions let the analysis continue. They confer no permission to change product policy, publish, spend, migrate or delete data. Record Oscar’s answer, date and affected text against the relevant ID.

## Phase 1

Approve, narrow or reject each [proposed principle](design-principles/SKILL.md) independently. The links give the supporting and contrary cases.

| ID | Proposal and choice for Oscar | Assumption pending review and effect |
| --- | --- | --- |
| [P1](design-principles/references/evidence.md#p1) | Name only what the records prove. Should a new competitive surface follow leaderboard eligibility? | Use verified public days for a rank. Keep manual imports in personal totals. A different cohort needs its own label and eligibility rule. |
| [P2](design-principles/references/evidence.md#p2) | Recover a whole day from its source, even when a trusted correction lowers the total. Which other failures, if any, may automatic catch-up skip? | Preserve the existing historical regression exception only. Keep explicit rejections visible and pending work recoverable. |
| [P3](design-principles/references/evidence.md#p3) | Check the audience for this action, now. Can any new audience export a private build? | Preserve owner-only private image exports. A new audience would need explicit authorization and revocation behavior. |
| [P4](design-principles/references/evidence.md#p4) | Let a synced build carry the conversation. Would a new team activity without a synced build justify a separate inbox? | Try the existing post path first. Require evidence of an unmet team need before proposing new moderation work. |
| [P5](design-principles/references/evidence.md#p5) | Share what must agree and isolate what can fail separately. When may callers share a loader as well as a view? | Keep loaders separate when authorization, freshness or availability differs. Combine only with evidence those contracts match. |

**Resolution** · P1–P5 pending. Existing documented behavior stays in force.

## Phase 2

Review these [goals and current readings](project-goals/SKILL.md) independently. Cadences and numerical growth, activation and local speed targets are proposals. The documented release and privacy requirements remain binding.

| ID | Proposal for Oscar | Basis and assumption pending review |
| --- | --- | --- |
| [G1](project-goals/references/baselines.md#m1) | Keep cumulative logged API value. Use positive seven-day net growth as a weekly signal? | The project names the total. A prior comparable total is missing. Treat declines as a prompt to reconcile corrections, never a reason to inflate usage. |
| [G2](project-goals/references/baselines.md#m2) | Aim for at least half of each mature 28-day signup cohort to have a retained personal sync and post receipt within 24 hours. Check weekly and after onboarding changes? | The current cohort falls short. Retention changes with deletion. Use this as a storage outcome. If the goal is a confirmed view, measure that separately with consent and a denominator that includes dropouts. |
| [G3](project-goals/references/baselines.md#m3) | Use ≤100 ms as a local three-day collector budget on a matched host whenever collector or runtime changes? | This screens for regressions on a small fixed input. Full warm sync and submit latency, partials and deadlines still require release telemetry. |
| [G4](project-goals/references/baselines.md#m4) | Keep zero failed invariants. Rerun the shared contract file on changes to the protocol, models or their callers? | Preserve all selected cases. An incomplete run cannot certify the contract. |
| [G5](project-goals/references/baselines.md#m5) | Require zero mismatched committed days in the last complete week. Check weekly and after aggregation changes? | Treat a discrepancy as an investigation. The query cannot certify omitted receipts, source identity or membership isolation. |

**Resolution** · G1–G5 pending as a decision procedure. No automatic releases or new telemetry. Keep live cohort aggregates local pending review of what belongs in a public repository.

## Phase 3

**D1 · 2026-12-29 · Pending.** Should a claim about seeing the first post require a separate observed view? [Proposed wording and tradeoff](empirical-research/references/decision-log.md#d1). For now use the [receipt comparison](empirical-research/references/example.md) for stored outcomes only. A browser success claim remains unknown. No additional event collection is authorized.

## Phase 4

The [two blind rounds](../../RUN_LOG.md#phase-4) matched all ten documented decisions. No incorrect pick required a rule change. The reasoning exposed two measurement gaps.

| ID | Pending decision | Assumption until Oscar responds |
| --- | --- | --- |
| [D2](empirical-research/references/decision-log.md#d2) | Require direct evidence for tasks after sync, such as a usable screenshot or visible dashboard? | Keep those claims separate from G2. Only a disposable measurement note was changed. |
| [D3](empirical-research/references/decision-log.md#d3) | Require the name of a failing invariant before crediting G4? | The shared checks give no evidence on streak or award behavior. No canonical edit. |
| Delegation | Are recommendations on label accuracy and where to keep state useful to delegate? | Keep all approvals with Oscar. These rounds compared recorded decisions, with no sample of direct instructions and no live product experiments on the ten proposals. |
