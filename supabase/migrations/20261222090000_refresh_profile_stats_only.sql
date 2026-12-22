-- Keep the same advisory lock as any in-flight combined refresh.
CREATE OR REPLACE FUNCTION public.refresh_profile_stats_snapshots()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_refreshed_at TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF NOT pg_catalog.pg_try_advisory_xact_lock(
    pg_catalog.hashtextextended('public.refresh_leaderboard_snapshots', 0)
  ) THEN
    RETURN;
  END IF;

  WITH usage_stats AS (
    SELECT
      d.user_id,
      COALESCE(SUM(d.output_tokens), 0)::NUMERIC AS total_output,
      COALESCE(SUM(d.cost_usd), 0)::NUMERIC AS total_cost,
      COUNT(*)::INTEGER AS row_count
    FROM public.daily_usage AS d
    GROUP BY d.user_id
  ),
  toolkit_stats AS (
    SELECT
      d.user_id,
      COUNT(DISTINCT breakdown.entry->>'model')::INTEGER AS model_count
    FROM public.daily_usage AS d
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE
        WHEN pg_catalog.jsonb_typeof(d.model_breakdown) = 'array'
          THEN d.model_breakdown
        ELSE '[]'::JSONB
      END
    ) AS breakdown(entry)
    WHERE NULLIF(breakdown.entry->>'model', '') IS NOT NULL
    GROUP BY d.user_id
  ),
  follower_stats AS (
    SELECT following_id AS user_id, COUNT(*)::INTEGER AS follower_count
    FROM public.follows
    GROUP BY following_id
  ),
  kudos_stats AS (
    SELECT p.user_id, COUNT(*)::INTEGER AS kudos_count
    FROM public.kudos AS k
    JOIN public.posts AS p ON p.id = k.post_id
    GROUP BY p.user_id
  ),
  crew_stats AS (
    SELECT referred_by AS user_id, COUNT(*)::INTEGER AS crew_count
    FROM public.users
    WHERE referred_by IS NOT NULL
    GROUP BY referred_by
  ),
  profile_values AS (
    SELECT
      u.id AS user_id,
      usage.user_id IS NOT NULL AS has_usage,
      COALESCE(usage.total_output, 0) AS output_value,
      CASE
        WHEN COALESCE(usage.row_count, 0) > 0
          THEN usage.total_cost / usage.row_count
        ELSE 0
      END AS intensity_value,
      CASE
        WHEN COALESCE(usage.row_count, 0) > 0
          THEN LEAST(
            100::NUMERIC,
            usage.row_count::NUMERIC
              / GREATEST(1, CURRENT_DATE - u.created_at::DATE)
              * 100
          )
        ELSE 0
      END AS consistency_value,
      COALESCE(toolkit.model_count, 0)::NUMERIC AS toolkit_value,
      (
        COALESCE(followers.follower_count, 0)
        + COALESCE(kudos.kudos_count, 0)
        + COALESCE(crew.crew_count, 0)
      )::NUMERIC AS community_value
    FROM public.users AS u
    LEFT JOIN usage_stats AS usage ON usage.user_id = u.id
    LEFT JOIN toolkit_stats AS toolkit ON toolkit.user_id = u.id
    LEFT JOIN follower_stats AS followers ON followers.user_id = u.id
    LEFT JOIN kudos_stats AS kudos ON kudos.user_id = u.id
    LEFT JOIN crew_stats AS crew ON crew.user_id = u.id
  ),
  distribution_size AS (
    SELECT COUNT(*)::NUMERIC AS usage_users
    FROM profile_values
    WHERE has_usage
  ),
  usage_ranks AS (
    SELECT
      user_id,
      RANK() OVER (ORDER BY output_value) - 1 AS output_lower,
      RANK() OVER (ORDER BY intensity_value) - 1 AS intensity_lower,
      RANK() OVER (ORDER BY consistency_value) - 1 AS consistency_lower,
      RANK() OVER (ORDER BY toolkit_value) - 1 AS toolkit_lower,
      RANK() OVER (ORDER BY community_value) - 1 AS community_lower
    FROM profile_values
    WHERE has_usage
  ),
  community_distribution AS (
    SELECT
      community_value,
      COUNT(*)::NUMERIC AS bucket_size,
      COALESCE(
        SUM(COUNT(*)) OVER (
          ORDER BY community_value
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ),
        0
      )::NUMERIC AS lower_count
    FROM profile_values
    WHERE has_usage
    GROUP BY community_value
  ),
  profile_percentiles AS (
    SELECT
      target.user_id,
      ROUND(
        100.0 * CASE WHEN target.has_usage THEN ranks.output_lower ELSE 0 END
        / NULLIF(size.usage_users + CASE WHEN target.has_usage THEN 0 ELSE 1 END, 0)
      )::INTEGER AS output,
      ROUND(
        100.0 * CASE WHEN target.has_usage THEN ranks.intensity_lower ELSE 0 END
        / NULLIF(size.usage_users + CASE WHEN target.has_usage THEN 0 ELSE 1 END, 0)
      )::INTEGER AS intensity,
      ROUND(
        100.0 * CASE WHEN target.has_usage THEN ranks.consistency_lower ELSE 0 END
        / NULLIF(size.usage_users + CASE WHEN target.has_usage THEN 0 ELSE 1 END, 0)
      )::INTEGER AS consistency,
      ROUND(
        100.0 * CASE WHEN target.has_usage THEN ranks.toolkit_lower ELSE 0 END
        / NULLIF(size.usage_users + CASE WHEN target.has_usage THEN 0 ELSE 1 END, 0)
      )::INTEGER AS toolkit,
      ROUND(
        100.0 * CASE
          WHEN target.has_usage THEN ranks.community_lower
          ELSE COALESCE(community_rank.lower_count + community_rank.bucket_size, 0)
        END
        / NULLIF(size.usage_users + CASE WHEN target.has_usage THEN 0 ELSE 1 END, 0)
      )::INTEGER AS community
    FROM profile_values AS target
    CROSS JOIN distribution_size AS size
    LEFT JOIN usage_ranks AS ranks ON ranks.user_id = target.user_id
    LEFT JOIN LATERAL (
      SELECT lower_count, bucket_size
      FROM community_distribution
      WHERE community_value < target.community_value
      ORDER BY community_value DESC
      LIMIT 1
    ) AS community_rank ON NOT target.has_usage
  )
  INSERT INTO public.profile_stats_snapshots (
    user_id,
    output,
    intensity,
    consistency,
    toolkit,
    community,
    refreshed_at
  )
  SELECT
    user_id,
    output,
    intensity,
    consistency,
    toolkit,
    community,
    v_refreshed_at
  FROM profile_percentiles
  ON CONFLICT (user_id) DO UPDATE SET
    output = EXCLUDED.output,
    intensity = EXCLUDED.intensity,
    consistency = EXCLUDED.consistency,
    toolkit = EXCLUDED.toolkit,
    community = EXCLUDED.community,
    refreshed_at = EXCLUDED.refreshed_at;

  DELETE FROM public.profile_stats_snapshots
  WHERE refreshed_at <> v_refreshed_at;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_profile_stats_snapshots() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refresh_profile_stats_snapshots() FROM anon;
REVOKE ALL ON FUNCTION public.refresh_profile_stats_snapshots() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_profile_stats_snapshots() TO service_role;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron') THEN
    RETURN;
  END IF;

  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname = 'refresh-leaderboard-snapshots'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'refresh-profile-stats-snapshots',
    '*/10 * * * *',
    'SELECT public.refresh_profile_stats_snapshots()'
  );
END;
$$;
