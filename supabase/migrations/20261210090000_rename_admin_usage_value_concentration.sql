-- This chart aggregates estimated API-equivalent usage value, not customer revenue.
CREATE FUNCTION public.admin_usage_value_concentration()
RETURNS TABLE (
  segment text,
  user_count bigint,
  total_usage_value numeric,
  pct_of_total numeric
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH user_usage_value AS (
    SELECT
      du.user_id,
      SUM(du.cost_usd) AS total_usage_value
    FROM daily_usage du
    WHERE du.user_id::text NOT LIKE 'a0000000-0000-4000-8000-%'
    GROUP BY du.user_id
    ORDER BY total_usage_value DESC
  ),
  ranked AS (
    SELECT
      user_id,
      total_usage_value,
      ROW_NUMBER() OVER (ORDER BY total_usage_value DESC) AS rank,
      SUM(total_usage_value) OVER () AS grand_total
    FROM user_usage_value
  ),
  segments AS (
    SELECT
      CASE
        WHEN rank <= 1 THEN 'top_1'
        WHEN rank <= 5 THEN 'top_5'
        WHEN rank <= 10 THEN 'top_10'
        ELSE 'rest'
      END AS segment,
      user_id,
      total_usage_value,
      grand_total
    FROM ranked
  )
  SELECT
    s.segment,
    COUNT(*)::bigint AS user_count,
    ROUND(SUM(s.total_usage_value)::numeric, 2) AS total_usage_value,
    ROUND(SUM(s.total_usage_value) * 100.0 / NULLIF(MAX(s.grand_total), 0), 1) AS pct_of_total
  FROM segments s
  GROUP BY s.segment
  ORDER BY
    CASE s.segment
      WHEN 'top_1' THEN 1
      WHEN 'top_5' THEN 2
      WHEN 'top_10' THEN 3
      ELSE 4
    END;
$$;

REVOKE ALL ON FUNCTION public.admin_usage_value_concentration()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_usage_value_concentration() TO service_role;

DROP FUNCTION public.admin_revenue_concentration();
