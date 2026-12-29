-- One read-only snapshot. Return aggregate counts only.
WITH calendar AS (
  SELECT date_trunc('day', now(), 'UTC') AS cutoff
), logged AS (
  SELECT count(*) AS logged_days,
         CASE WHEN count(*) = count(cost_usd) THEN sum(cost_usd) END AS logged_usd
  FROM public.daily_usage
), windows AS (
  SELECT cutoff - offset_days * interval '24 hours' AS starts
  FROM calendar CROSS JOIN (VALUES (29), (57)) AS periods(offset_days)
), activation AS (
  SELECT starts, count(u.id) AS signups,
         count(u.id) FILTER (WHERE EXISTS (
           SELECT 1 FROM public.usage_submission_outcomes o
           WHERE o.user_id = u.id
             AND o.created_at >= u.created_at
             AND o.created_at < u.created_at + interval '24 hours'
             AND o.outcome->>'status' = 'committed'
             AND o.outcome#>>'{result,usage_id}' IS NOT NULL
             AND o.outcome#>>'{result,post_id}' IS NOT NULL
         )) AS reached
  FROM windows LEFT JOIN public.users u
    ON u.created_at >= starts AND u.created_at < starts + interval '672 hours'
    AND u.id::text NOT LIKE 'a0000000-0000-4000-8000-%'
  GROUP BY starts
), receipts AS (
  SELECT DISTINCT o.user_id, o.date
  FROM public.usage_submission_outcomes o CROSS JOIN calendar
  WHERE o.created_at >= cutoff - interval '168 hours' AND o.created_at < cutoff
    AND o.outcome->>'status' = 'committed'
), devices AS (
  SELECT user_id, date, sum(total_tokens) AS tokens, sum(cost_usd) AS usd
  FROM public.device_usage JOIN receipts USING (user_id, date)
  GROUP BY user_id, date
), reconciliation AS (
  SELECT count(*) AS checked_days,
         CASE WHEN count(*) > 0 THEN count(*) FILTER (
           WHERE d.id IS NULL OR v.user_id IS NULL
              OR d.cost_usd IS DISTINCT FROM v.usd
              OR d.total_tokens IS DISTINCT FROM v.tokens
         ) END AS mismatches
  FROM receipts LEFT JOIN public.daily_usage d USING (user_id, date)
  LEFT JOIN devices v USING (user_id, date)
)
SELECT now() AS measured_at, logged.*,
       (SELECT jsonb_agg(jsonb_build_object(
          'start', starts, 'signups', signups, 'reached', reached,
          'pct', round(100.0 * reached / nullif(signups, 0), 1)
        ) ORDER BY starts DESC) FROM activation) AS cohorts,
       reconciliation.*
FROM logged CROSS JOIN reconciliation;
