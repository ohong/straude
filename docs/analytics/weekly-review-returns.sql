-- Run in the Straude PostHog SQL editor. The first observed sync starts week one.
WITH
    first_syncs AS (
        SELECT distinct_id AS account, min(toTimeZone(timestamp, 'UTC')) AS synced_at
        FROM events
        WHERE event = 'first_sync_confirmed'
            AND properties.$lib = 'straude-web-server'
            AND properties.has_analytics_consent = true
            AND timestamp < now()
        GROUP BY distinct_id
    ),
    review_visits AS (
        SELECT distinct_id AS account, toTimeZone(timestamp, 'UTC') AS visited_at
        FROM events
        WHERE event = '$pageview'
            AND timestamp >= toMonday(toTimeZone(now(), 'UTC')) - INTERVAL 11 WEEK
            AND timestamp < now()
            AND domain(properties.$current_url) = 'straude.com'
            AND path(properties.$current_url) IN ('/recap', '/recap/')
    ),
    account_reviews AS (
        SELECT s.account AS account, s.synced_at AS synced_at,
            countIf(v.visited_at >= s.synced_at + INTERVAL 21 DAY
                AND v.visited_at < s.synced_at + INTERVAL 28 DAY) AS week_four_visits,
            uniqExactIf(toMonday(v.visited_at), v.visited_at >= s.synced_at
                AND v.visited_at < s.synced_at + INTERVAL 28 DAY) AS review_weeks
        FROM first_syncs AS s
        LEFT JOIN review_visits AS v ON s.account = v.account
        WHERE s.synced_at >= toMonday(toTimeZone(now(), 'UTC')) - INTERVAL 11 WEEK
        GROUP BY s.account, s.synced_at
    )
SELECT toMonday(synced_at) AS cohort_monday_utc,
    count() AS observed_first_syncs,
    countIf(synced_at + INTERVAL 28 DAY <= now()) AS eligible_accounts,
    countIf(synced_at + INTERVAL 28 DAY <= now() AND week_four_visits > 0) AS week_four_reviewers,
    countIf(synced_at + INTERVAL 28 DAY <= now() AND review_weeks > 1) AS repeat_reviewers,
    round(100.0 * week_four_reviewers / nullIf(eligible_accounts, 0), 1) AS week_four_review_pct
FROM account_reviews
GROUP BY cohort_monday_utc
ORDER BY cohort_monday_utc DESC
