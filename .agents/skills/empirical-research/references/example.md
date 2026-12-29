# Can a stored day replace the first-sync receipt?

**Reject the day-only shortcut for G2.** Two of 75 signups would change classification. The proposal is hypothetical. The comparison used real aggregate outcomes on 2026-12-29 at 19:05 UTC from the Straude project with code at [6401193f](https://github.com/ohong/straude/commit/6401193fc853ab668195a1c236bd69382ca0e225).

## Decision

The proposed shortcut uses the first personal `daily_usage.created_at` within 24 hours of signup, dropping the outcome lookup. Under [P1](../../design-principles/references/evidence.md#p1) and [M2](../../project-goals/references/baselines.md#m2), any disagreement rules out a drop-in replacement. Counting a day alone can change the reported signup rate without helping a single builder. Keep the same denominator and protect P3 by comparing membership inside the database. No identity is returned. The query cannot change G1 or G5 and does not measure runtime savings.

| Signup window in UTC | Profiles | Retained receipt | Day only | Extra / missed | Day with active account, errors | Linked usage and post, errors |
| --- | --- | --- | --- | --- | --- | --- |
| Nov 30–Dec 27 | 22 | 7 | 8 | 1 / 0 | 0 | 0 |
| Nov 2–29 | 27 | 16 | 17 | 1 / 0 | 0 | 0 |
| Oct 5–Nov 1, additional check | 26 | 13 | 13 | 0 / 0 | 0 | 0 |

| Criterion | Finding for the day-only shortcut |
| --- | --- |
| P1 and G2 · same retained completions | **Violates.** 36/75 → 38/75, two extras and no misses. The newest cohort moves from 31.8% to 36.4%. Both readings miss the proposed 50%. |
| P3 · keep identities out of the result | **Supports.** The comparison returns counts by cohort only. |
| G1 and G5 · underlying totals and reconciliation | **Unchanged** in the repeated baseline readings at 19:01 and 19:13 UTC. The candidate is read-only. |
| Browser completion and query speed | **Unknown.** No observed view or timing comparison. |

## Challenge

The two recent windows suggested a lifecycle difference. [95db233b](https://github.com/ohong/straude/commit/95db233b5d4323b7e9bc8bbc7e772d2538ffbadb) · `supabase/migrations/20261117000000_atomic_account_deletion.sql` removes receipts and posts but retains daily totals. Requiring a currently undeleted profile **only in the numerator** removed both differences. The earlier, disjoint cohort agreed under all three alternatives. Independently checking for a linked post and day also agreed per profile across all 75. At 19:19 UTC, a separate run of the SQL below reproduced every count. No query failures or retries.

**High confidence** in rejecting equivalence for the unfiltered shortcut. **Limited confidence** that the adjusted shortcut would generalize. It tests present account state and a day, with no proof of a post at commit. [194a4cdd](https://github.com/ohong/straude/commit/194a4cddfd1445f2629391bf7aedc7d84142b120) · `supabase/migrations/20261221090300_submit_active_account.sql` writes both IDs into the receipt. Reconsider if Oscar wants first stored usage alone, or a versioned contract and independent cohorts establish the same post guarantee. None of these counts verifies a browser visit. See [D1](decision-log.md#d1).

## Reproduce

Run this read-only statement once with the [M2 access and disclosure constraints](../../project-goals/references/baselines.md#reading-the-hosted-snapshot). It fixes the windows, while later deletions can change retained evidence.

```sql
WITH signups AS (
  SELECT id, created_at, deleted_at,
         date '2026-10-05' + 28 * (((created_at AT TIME ZONE 'UTC')::date
             - date '2026-10-05') / 28) AS cohort
  FROM public.users
  WHERE created_at >= timestamptz '2026-10-05 00:00Z'
    AND created_at < timestamptz '2026-12-28 00:00Z'
    AND id::text NOT LIKE 'a0000000-0000-4000-8000-%'
), flags AS (
  SELECT cohort, u.deleted_at IS NULL AS active,
    EXISTS (
      SELECT 1 FROM public.usage_submission_outcomes o
      WHERE o.user_id = u.id AND o.outcome->>'status' = 'committed'
        AND o.outcome#>>'{result,usage_id}' IS NOT NULL
        AND o.outcome#>>'{result,post_id}' IS NOT NULL
        AND o.created_at >= u.created_at
        AND o.created_at < u.created_at + interval '24 hours'
    ) AS receipt,
    EXISTS (
      SELECT 1 FROM public.daily_usage d WHERE d.user_id = u.id
        AND d.created_at >= u.created_at
        AND d.created_at < u.created_at + interval '24 hours'
    ) AS day,
    EXISTS (
      SELECT 1 FROM public.daily_usage d
      JOIN public.posts p ON p.daily_usage_id = d.id AND p.user_id = d.user_id
      WHERE d.user_id = u.id AND d.created_at >= u.created_at
        AND d.created_at < u.created_at + interval '24 hours'
        AND p.created_at >= u.created_at
        AND p.created_at < u.created_at + interval '24 hours'
    ) AS linked
  FROM signups u
)
SELECT cohort, count(*) AS n, count(*) FILTER (WHERE receipt) AS reached,
       count(*) FILTER (WHERE day) AS day_only,
       count(*) FILTER (WHERE day AND NOT receipt) AS extra,
       count(*) FILTER (WHERE receipt AND NOT day) AS missed,
       count(*) FILTER (WHERE receipt <> (day AND active)) AS adjusted_errors,
       count(*) FILTER (WHERE receipt <> linked) AS link_errors
FROM flags GROUP BY cohort ORDER BY cohort;
```
