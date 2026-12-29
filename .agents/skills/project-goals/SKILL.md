---
name: project-goals
description: Judge a Straude change to onboarding, the CLI collector, usage protocol or database rollups against logged API value, signup-to-post conversion, local speed and accounting integrity.
---

# Is this good enough for Straude?

A builder should be able to log a day once and see it in the right audience. Use [methods and dated readings](references/baselines.md) for the affected goal and its guardrails. Report **met**, **missed** or **unknown** against each target. This summary uses 2026-12-29 UTC observations.

| Goal | Baseline | Target | Method and cadence |
| --- | --- | --- | --- |
| G1 · Project, cumulative API-equivalent USD in all personal days | $8,839,283.7333 | Positive net change over 7 days, proposed | [M1](references/baselines.md#m1) weekly |
| G2 · Web and API, new profiles with a retained personal sync and post receipt in 24 h | 7/22 (31.8%) | ≥50% of a mature 28-day cohort, proposed | [M2](references/baselines.md#m2) weekly and after onboarding changes |
| G3 · CLI, three-day offline collection, median of warm p95s | 59.0 ms, repeat 82.8 ms | ≤100 ms on matched hardware, proposed | [M3](references/baselines.md#m3) on collector or runtime changes |
| G4 · Shared, failed protocol and model invariants | 0/7 | 0 failures, no missing cases | [M4](references/baselines.md#m4) on protocol, model or caller changes |
| G5 · Supabase, committed user-days disagreeing with device totals | 0/785 | 0 cost or token mismatches | [M5](references/baselines.md#m5) weekly and after changes to aggregation |

G1 is the project’s stated metric. A valid downward correction beats inflated growth. Protect access, attribution and replay safety independently. Never count a private workspace contribution toward G1. A passing local collection time leaves the separate full-sync release gate open.

Use comparable inputs. Empty cohorts, omitted checks and unavailable evidence are unknown. A required failure blocks acceptance. Proposed thresholds guide investigation pending [Oscar’s review](../OPEN_QUESTIONS.md#phase-2). Refresh this dated summary from the measurement record when inputs change.
