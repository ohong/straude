-- Row locks on the account require UPDATE on at least one column.
GRANT SELECT (id, deleted_at, timezone), UPDATE (updated_at) ON public.users TO service_role;
-- recalculate_user_level runs with the caller's privileges.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_levels TO service_role;

CREATE OR REPLACE FUNCTION public.recalculate_user_level(p_user_id uuid)
RETURNS public.user_levels
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  user_tz text;
  user_today date;
  window_start date;
  computed_level integer;
  current_cost numeric;
  current_active_days integer;
  result_row public.user_levels%ROWTYPE;
BEGIN
  SELECT COALESCE(NULLIF(timezone, ''), 'UTC')
  INTO user_tz
  FROM public.users
  WHERE id = p_user_id AND deleted_at IS NULL
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Gracefully handle invalid timezone values by falling back to UTC
  BEGIN
    user_today := (now() AT TIME ZONE user_tz)::date;
  EXCEPTION WHEN OTHERS THEN
    user_today := (now() AT TIME ZONE 'UTC')::date;
  END;

  window_start := user_today - 29;

  SELECT
    COALESCE(SUM(d.cost_usd), 0),
    COUNT(DISTINCT d.date)::integer
  INTO current_cost, current_active_days
  FROM public.daily_usage d
  WHERE d.user_id = p_user_id
    AND d.date BETWEEN window_start AND user_today;

  computed_level := CASE
    WHEN current_active_days >= 28 AND current_cost >= 2000 THEN 8
    WHEN current_active_days >= 24 AND current_cost >= 1000 THEN 7
    WHEN current_active_days >= 20 AND current_cost >= 500 THEN 6
    WHEN current_active_days >= 15 AND current_cost >= 250 THEN 5
    WHEN current_active_days >= 10 AND current_cost >= 100 THEN 4
    WHEN current_active_days >= 7 AND current_cost >= 40 THEN 3
    WHEN current_active_days >= 3 AND current_cost >= 10 THEN 2
    WHEN current_active_days >= 1 AND current_cost >= 1 THEN 1
    ELSE 0
  END;

  IF computed_level = 0 THEN
    DELETE FROM public.user_levels
    WHERE user_id = p_user_id;
    RETURN NULL;
  END IF;

  INSERT INTO public.user_levels (
    user_id,
    level,
    best_window_start,
    best_window_end,
    best_window_cost_usd,
    best_window_active_days,
    promoted_at,
    updated_at
  )
  VALUES (
    p_user_id,
    computed_level,
    window_start,
    user_today,
    current_cost,
    current_active_days,
    now(),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET
    level = EXCLUDED.level,
    best_window_start = EXCLUDED.best_window_start,
    best_window_end = EXCLUDED.best_window_end,
    best_window_cost_usd = EXCLUDED.best_window_cost_usd,
    best_window_active_days = EXCLUDED.best_window_active_days,
    promoted_at = CASE
      WHEN public.user_levels.level <> EXCLUDED.level THEN now()
      ELSE public.user_levels.promoted_at
    END,
    updated_at = now()
  RETURNING * INTO result_row;

  RETURN result_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_usage_day_v2(
  p_user_id UUID,
  p_request_id TEXT,
  p_source TEXT,
  p_timezone TEXT,
  p_installation JSONB,
  p_collector JSONB,
  p_entry JSONB,
  p_canonical_payload_hash TEXT,
  p_is_verified BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_date DATE := (p_entry ->> 'date')::DATE;
  v_content_hash TEXT := p_entry ->> 'content_hash';
  v_device_id UUID := (p_installation ->> 'id')::UUID;
  v_previous_device_id UUID := NULLIF(p_installation ->> 'previous_device_id', '')::UUID;
  v_device_name TEXT := NULLIF(p_installation ->> 'name', '');
  v_lock_device_id UUID;
  v_current_canonical UUID;
  v_previous_canonical UUID;
  v_canonical_device_id UUID;
  v_existing_outcome public.usage_submission_outcomes%ROWTYPE;
  v_existing_agent public.usage_agent_daily%ROWTYPE;
  v_agent JSONB;
  v_existing_collector JSONB;
  v_migration_id TEXT := NULLIF(p_entry ->> 'migration_id', '');
  v_trusted_partitioned_snapshot BOOLEAN :=
    p_is_verified
    AND p_source = 'cli'
    AND p_collector ->> 'name' = 'ccusage'
    AND COALESCE(
      public.usage_collector_version(p_collector ->> 'version') >= ARRAY[20, 0, 18]::NUMERIC[],
      false
    )
    AND p_collector ->> 'pricing_mode' = 'online';
  v_authoritative BOOLEAN :=
    v_trusted_partitioned_snapshot
    AND COALESCE((p_entry ->> 'authoritative_correction')::BOOLEAN, false)
    AND NULLIF(p_entry ->> 'migration_id', '') = 'ccusage-by-agent-v2';
  v_legacy_authoritative BOOLEAN :=
    p_is_verified
    AND p_source = 'cli'
    AND p_collector ->> 'name' = 'legacy-ccusage'
    AND COALESCE((p_entry ->> 'authoritative_correction')::BOOLEAN, false)
    AND NULLIF(p_entry ->> 'migration_id', '') = 'legacy-codex-correction-v1';
  v_previous_cost NUMERIC;
  v_usage_id UUID;
  v_post_id UUID;
  v_action TEXT;
  v_device_count INTEGER;
  v_daily_total NUMERIC;
  v_outcome JSONB;
  v_reconciliation_candidate_id UUID;
  v_possible_duplicate_device_id UUID;
  v_candidate_status TEXT;
BEGIN
  -- Concurrent submissions can share this lock. Account deletion takes FOR UPDATE.
  PERFORM FROM public.users WHERE id = p_user_id AND deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account unavailable' USING ERRCODE = '42501';
  END IF;

  IF p_source NOT IN ('cli', 'web') THEN
    RAISE EXCEPTION 'invalid source' USING ERRCODE = '22023';
  END IF;
  IF p_timezone IS NULL OR p_timezone = '' THEN
    RAISE EXCEPTION 'timezone is required' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_installation) <> 'object'
    OR jsonb_typeof(p_collector) <> 'object'
    OR jsonb_typeof(p_entry) <> 'object'
    OR jsonb_typeof(p_entry -> 'agents') <> 'array'
  THEN
    RAISE EXCEPTION 'invalid usage payload' USING ERRCODE = '22023';
  END IF;
  IF p_source = 'web' THEN
    v_device_id := public.usage_web_installation_id(p_user_id);
    v_previous_device_id := NULL;
    v_device_name := COALESCE(v_device_name, 'web-import');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::TEXT || ':' || v_date::TEXT, 0)
  );
  FOR v_lock_device_id IN
    SELECT DISTINCT device_id
    FROM unnest(ARRAY[v_device_id, v_previous_device_id]) AS ids(device_id)
    WHERE device_id IS NOT NULL
    ORDER BY device_id
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('usage-installation:' || v_lock_device_id::TEXT, 0)
    );
  END LOOP;

  SELECT *
  INTO v_existing_outcome
  FROM public.usage_submission_outcomes
  WHERE user_id = p_user_id
    AND request_id = p_request_id
    AND date = v_date
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_outcome.content_hash = v_content_hash
      AND v_existing_outcome.canonical_payload_hash = p_canonical_payload_hash
    THEN
      RETURN v_existing_outcome.outcome || jsonb_build_object('status', 'unchanged');
    END IF;
    RETURN jsonb_build_object(
      'date', v_date,
      'status', 'identity_conflict',
      'error', jsonb_build_object(
        'code', 'idempotency_conflict',
        'message', 'request_id and date already committed with different content'
      )
    );
  END IF;

  -- A pending candidate blocks the device until it is merged or resolved. Each
  -- blocked date adds token-only evidence; proof merges the pair in place.
  LOOP
    SELECT candidate.id
    INTO v_reconciliation_candidate_id
    FROM public.usage_device_reconciliation_candidates AS candidate
    WHERE candidate.user_id = p_user_id
      AND candidate.status IN ('proof_merge', 'ambiguous')
      AND (
        candidate.device_id_a IN (v_device_id, v_previous_device_id)
        OR candidate.device_id_b IN (v_device_id, v_previous_device_id)
      )
    ORDER BY candidate.created_at
    LIMIT 1;
    EXIT WHEN v_reconciliation_candidate_id IS NULL;

    v_candidate_status := public.apply_usage_device_overlap_evidence(
      p_user_id,
      v_reconciliation_candidate_id,
      ARRAY[v_device_id, v_previous_device_id],
      v_date,
      p_entry
    );
    IF v_candidate_status <> 'merged' THEN
      RETURN jsonb_build_object(
        'date', v_date,
        'status', 'identity_conflict',
        'error', jsonb_build_object(
          'code', 'device_reconciliation_required',
          'message', 'Device identity must be resolved before usage can be submitted'
        )
      );
    END IF;
  END LOOP;

  SELECT canonical_device_id
  INTO v_current_canonical
  FROM public.usage_installation_aliases
  WHERE user_id = p_user_id
    AND device_id = v_device_id
  FOR UPDATE;

  IF v_previous_device_id IS NOT NULL THEN
    SELECT canonical_device_id
    INTO v_previous_canonical
    FROM public.usage_installation_aliases
    WHERE user_id = p_user_id
      AND device_id = v_previous_device_id
    FOR UPDATE;
  END IF;

  IF v_current_canonical IS NOT NULL
    AND v_previous_canonical IS NOT NULL
    AND v_current_canonical <> v_previous_canonical
  THEN
    RETURN jsonb_build_object(
      'date', v_date,
      'status', 'identity_conflict',
      'error', jsonb_build_object(
        'code', 'installation_alias_conflict',
        'message', 'installation and previous_device_id resolve to different identities'
      )
    );
  END IF;

  v_canonical_device_id := COALESCE(
    v_current_canonical,
    v_previous_canonical,
    v_previous_device_id,
    v_device_id
  );
  INSERT INTO public.usage_installation_aliases (
    device_id,
    user_id,
    canonical_device_id,
    name,
    updated_at
  )
  VALUES (
    v_device_id,
    p_user_id,
    v_canonical_device_id,
    v_device_name,
    pg_catalog.now()
  )
  ON CONFLICT (user_id, device_id) DO UPDATE
  SET name = COALESCE(EXCLUDED.name, public.usage_installation_aliases.name),
      updated_at = pg_catalog.now();

  IF v_previous_device_id IS NOT NULL THEN
    INSERT INTO public.usage_installation_aliases (
      device_id,
      user_id,
      canonical_device_id,
      updated_at
    )
    VALUES (
      v_previous_device_id,
      p_user_id,
      v_canonical_device_id,
      pg_catalog.now()
    )
    ON CONFLICT (user_id, device_id) DO NOTHING;
  END IF;

  IF v_device_name IS NOT NULL THEN
    SELECT alias.canonical_device_id
    INTO v_possible_duplicate_device_id
    FROM public.usage_installation_aliases AS alias
    WHERE alias.user_id = p_user_id
      AND alias.canonical_device_id <> v_canonical_device_id
      AND lower(pg_catalog.regexp_replace(alias.name, '[^a-zA-Z0-9]+', '', 'g'))
        = lower(pg_catalog.regexp_replace(v_device_name, '[^a-zA-Z0-9]+', '', 'g'))
    ORDER BY alias.created_at, alias.canonical_device_id
    LIMIT 1;

    IF v_possible_duplicate_device_id IS NOT NULL THEN
      INSERT INTO public.usage_device_reconciliation_candidates (
        user_id,
        device_id_a,
        device_id_b,
        normalized_hostname,
        status,
        proof
      )
      VALUES (
        p_user_id,
        CASE
          WHEN v_canonical_device_id::TEXT < v_possible_duplicate_device_id::TEXT
            THEN v_canonical_device_id
          ELSE v_possible_duplicate_device_id
        END,
        CASE
          WHEN v_canonical_device_id::TEXT < v_possible_duplicate_device_id::TEXT
            THEN v_possible_duplicate_device_id
          ELSE v_canonical_device_id
        END,
        lower(pg_catalog.regexp_replace(v_device_name, '[^a-zA-Z0-9]+', '', 'g')),
        'ambiguous',
        jsonb_build_object('algorithm', 'hostname-quarantine-v1')
      )
      ON CONFLICT (user_id, device_id_a, device_id_b) DO NOTHING;

      SELECT candidate.id
      INTO v_reconciliation_candidate_id
      FROM public.usage_device_reconciliation_candidates AS candidate
      WHERE candidate.user_id = p_user_id
        AND candidate.device_id_a IN (
          v_canonical_device_id, v_possible_duplicate_device_id
        )
        AND candidate.device_id_b IN (
          v_canonical_device_id, v_possible_duplicate_device_id
        );
      IF v_reconciliation_candidate_id IS NOT NULL THEN
        -- Token-identical overlap may merge a pending pair. User decisions
        -- remain separate while their evidence is refreshed.
        v_candidate_status := public.apply_usage_device_overlap_evidence(
          p_user_id,
          v_reconciliation_candidate_id,
          ARRAY[v_canonical_device_id],
          v_date,
          p_entry
        );
        IF v_candidate_status = 'merged' THEN
          SELECT alias.canonical_device_id
          INTO v_canonical_device_id
          FROM public.usage_installation_aliases AS alias
          WHERE alias.user_id = p_user_id
            AND alias.device_id = v_device_id;
        ELSIF v_candidate_status IN ('proof_merge', 'ambiguous') THEN
          RETURN jsonb_build_object(
            'date', v_date,
            'status', 'identity_conflict',
            'error', jsonb_build_object(
              'code', 'device_reconciliation_required',
              'message', 'Device identity must be resolved before usage can be submitted'
            )
          );
        END IF;
      END IF;
    END IF;
  END IF;

  SELECT cost_usd
  INTO v_previous_cost
  FROM public.daily_usage
  WHERE user_id = p_user_id
    AND date = v_date
  FOR UPDATE;
  v_action := CASE WHEN FOUND THEN 'updated' ELSE 'created' END;

  -- Fence every deletion target as well as the incoming sources below. A
  -- partial authoritative snapshot can omit a source from a newer collector;
  -- partitioned replacement can also implicitly remove a legacy source.
  -- Lock the device-day inventory before evaluating either deletion predicate.
  PERFORM 1 FROM public.usage_agent_daily
  WHERE user_id = p_user_id AND date = v_date
    AND device_id = v_canonical_device_id
  ORDER BY agent FOR UPDATE;

  IF v_trusted_partitioned_snapshot AND EXISTS (
    SELECT 1 FROM public.usage_agent_daily AS stored
    WHERE stored.user_id = p_user_id AND stored.date = v_date
      AND stored.device_id = v_canonical_device_id
      AND public.usage_collector_version(stored.collector ->> 'version')
        > public.usage_collector_version(p_collector ->> 'version')
      AND (
        (v_authoritative AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_entry -> 'agents') AS submitted(value)
          WHERE submitted.value ->> 'agent' = stored.agent
        ))
        OR (stored.agent = 'legacy-unpartitioned' AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(p_entry -> 'agents') AS submitted(value)
          WHERE submitted.value ->> 'agent' = 'legacy-unpartitioned'
        ))
      )
  ) THEN
    RETURN jsonb_build_object(
      'date', v_date, 'status', 'permanent_error',
      'error', jsonb_build_object(
        'code', 'usage_collector_outdated',
        'message', 'This date includes usage from a newer ccusage collector. Update with npx straude@latest and recollect every source before replacing it.'
      )
    );
  END IF;

  -- Decide the whole date before writing any agent. A skipped component must
  -- never be reported as committed or seal the CLI's contiguous watermark.
  FOR v_agent IN
    SELECT value FROM jsonb_array_elements(p_entry -> 'agents')
  LOOP
    IF v_agent ->> 'agent' = 'legacy-unpartitioned' AND EXISTS (
      SELECT 1 FROM public.usage_agent_daily
      WHERE user_id = p_user_id AND date = v_date
        AND device_id = v_canonical_device_id AND agent <> 'legacy-unpartitioned'
    ) THEN
      RETURN jsonb_build_object(
        'date', v_date, 'status', 'permanent_error',
        'error', jsonb_build_object(
          'code', 'usage_protocol_upgrade_required',
          'message', 'This date already uses per-agent accounting. Update the CLI with npx straude@latest.'
        )
      );
    END IF;

    IF v_agent ->> 'agent' = 'legacy-unpartitioned' THEN
      -- The old server can write after the migration backfill. Compare its
      -- current device total, so a stale legacy retry cannot erase those writes.
      SELECT cost_usd, input_tokens, output_tokens, reasoning_output_tokens,
        cache_creation_tokens, cache_read_tokens, total_tokens,
        (
          SELECT collector FROM public.usage_agent_daily AS legacy
          WHERE legacy.user_id = p_user_id AND legacy.date = v_date
            AND legacy.device_id = v_canonical_device_id
            AND legacy.agent = 'legacy-unpartitioned'
        )
      INTO v_existing_agent.cost_usd, v_existing_agent.input_tokens,
        v_existing_agent.output_tokens, v_existing_agent.reasoning_output_tokens,
        v_existing_agent.cache_creation_tokens, v_existing_agent.cache_read_tokens,
        v_existing_agent.total_tokens, v_existing_collector
      FROM public.device_usage
      WHERE user_id = p_user_id AND date = v_date AND device_id = v_canonical_device_id
      FOR UPDATE;
    ELSE
      SELECT * INTO v_existing_agent FROM public.usage_agent_daily
      WHERE user_id = p_user_id AND date = v_date
        AND device_id = v_canonical_device_id AND agent = v_agent ->> 'agent'
      FOR UPDATE;
      v_existing_collector := v_existing_agent.collector;
    END IF;

    -- Check collector provenance before any override or monotonic-growth rule.
    -- An older snapshot can contain the very overcount a newer collector fixed.
    -- Keep the whole date unchanged, including otherwise valid new sources.
    IF FOUND
      AND p_source = 'cli'
      AND v_existing_collector ->> 'name' = 'ccusage'
      AND public.usage_collector_version(v_existing_collector ->> 'version') IS NOT NULL
      AND (
        p_collector ->> 'name' IS DISTINCT FROM 'ccusage'
        OR public.usage_collector_version(p_collector ->> 'version') IS NULL
        OR public.usage_collector_version(p_collector ->> 'version')
          < public.usage_collector_version(v_existing_collector ->> 'version')
      )
    THEN
      RETURN jsonb_build_object(
        'date', v_date, 'status', 'permanent_error',
        'error', jsonb_build_object(
          'code', 'usage_collector_outdated',
          'message', 'This date was synced with a newer ccusage collector. Update with npx straude@latest and recollect this date.'
        )
      );
    END IF;

    IF FOUND AND NOT (
      v_authoritative
      OR (v_legacy_authoritative AND v_agent ->> 'agent' = 'legacy-unpartitioned')
      -- Trusted complete source snapshots may reprice or redistribute tokens.
      -- Total tokens measures snapshot progress; prices and categories do not.
      OR (v_trusted_partitioned_snapshot
        AND (v_agent ->> 'total_tokens')::BIGINT >= v_existing_agent.total_tokens)
      -- A newer ccusage collector is the source of truth for rows an older one
      -- wrote, even when the corrected snapshot is smaller. An unparseable or
      -- missing stored version counts as older.
      OR (v_trusted_partitioned_snapshot
        AND COALESCE(
          public.usage_collector_version(v_existing_collector ->> 'version'),
          ARRAY[-1]::NUMERIC[]
        ) < public.usage_collector_version(p_collector ->> 'version'))
      OR (
        (v_agent ->> 'cost_usd')::NUMERIC >= v_existing_agent.cost_usd
        AND (v_agent ->> 'input_tokens')::BIGINT >= v_existing_agent.input_tokens
        AND (v_agent ->> 'output_tokens')::BIGINT >= v_existing_agent.output_tokens
        AND (v_agent ->> 'reasoning_output_tokens')::BIGINT >= v_existing_agent.reasoning_output_tokens
        AND (v_agent ->> 'cache_creation_tokens')::BIGINT >= v_existing_agent.cache_creation_tokens
        AND (v_agent ->> 'cache_read_tokens')::BIGINT >= v_existing_agent.cache_read_tokens
        AND (v_agent ->> 'total_tokens')::BIGINT >= v_existing_agent.total_tokens
      )
    ) THEN
      RETURN jsonb_build_object(
        'date', v_date, 'status', 'permanent_error',
        'error', jsonb_build_object(
          'code', 'usage_regression_rejected',
          'message', 'The snapshot has less usage than stored. Restore complete local logs and retry this date.'
        )
      );
    END IF;
  END LOOP;

  FOR v_agent IN
    SELECT value FROM jsonb_array_elements(p_entry -> 'agents')
  LOOP
      INSERT INTO public.usage_agent_daily (
        user_id,
        date,
        device_id,
        agent,
        models,
        input_tokens,
        output_tokens,
        reasoning_output_tokens,
        cache_creation_tokens,
        cache_read_tokens,
        total_tokens,
        cost_usd,
        model_breakdown,
        content_hash,
        collector,
        migration_id,
        updated_at
      )
      VALUES (
        p_user_id,
        v_date,
        v_canonical_device_id,
        v_agent ->> 'agent',
        ARRAY(SELECT jsonb_array_elements_text(v_agent -> 'models')),
        (v_agent ->> 'input_tokens')::BIGINT,
        (v_agent ->> 'output_tokens')::BIGINT,
        (v_agent ->> 'reasoning_output_tokens')::BIGINT,
        (v_agent ->> 'cache_creation_tokens')::BIGINT,
        (v_agent ->> 'cache_read_tokens')::BIGINT,
        (v_agent ->> 'total_tokens')::BIGINT,
        (v_agent ->> 'cost_usd')::NUMERIC,
        v_agent -> 'model_breakdown',
        v_content_hash,
        p_collector,
        v_migration_id,
        pg_catalog.now()
      )
      ON CONFLICT (user_id, date, device_id, agent) DO UPDATE
      SET models = EXCLUDED.models,
          input_tokens = EXCLUDED.input_tokens,
          output_tokens = EXCLUDED.output_tokens,
          reasoning_output_tokens = EXCLUDED.reasoning_output_tokens,
          cache_creation_tokens = EXCLUDED.cache_creation_tokens,
          cache_read_tokens = EXCLUDED.cache_read_tokens,
          total_tokens = EXCLUDED.total_tokens,
          cost_usd = EXCLUDED.cost_usd,
          model_breakdown = EXCLUDED.model_breakdown,
          content_hash = EXCLUDED.content_hash,
          collector = EXCLUDED.collector,
          migration_id = EXCLUDED.migration_id,
          updated_at = pg_catalog.now();
  END LOOP;

  IF v_trusted_partitioned_snapshot
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_entry -> 'agents') AS submitted(value)
      WHERE submitted.value ->> 'agent' = 'legacy-unpartitioned'
    )
  THEN
    DELETE FROM public.usage_agent_daily
    WHERE user_id = p_user_id
      AND date = v_date
      AND device_id = v_canonical_device_id
      AND agent = 'legacy-unpartitioned';
  END IF;

  IF v_authoritative THEN
    DELETE FROM public.usage_agent_daily
    WHERE user_id = p_user_id
      AND date = v_date
      AND device_id = v_canonical_device_id
      AND agent NOT IN (
        SELECT value ->> 'agent'
        FROM jsonb_array_elements(p_entry -> 'agents')
      );
  END IF;

  WITH agent_totals AS (
    SELECT
      COALESCE(sum(cost_usd), 0) AS cost_usd,
      COALESCE(sum(input_tokens), 0) AS input_tokens,
      COALESCE(sum(output_tokens), 0) AS output_tokens,
      COALESCE(sum(reasoning_output_tokens), 0) AS reasoning_output_tokens,
      COALESCE(sum(cache_creation_tokens), 0) AS cache_creation_tokens,
      COALESCE(sum(cache_read_tokens), 0) AS cache_read_tokens,
      COALESCE(sum(total_tokens), 0) AS total_tokens,
      count(*)::INTEGER AS session_count
    FROM public.usage_agent_daily
    WHERE user_id = p_user_id
      AND date = v_date
      AND device_id = v_canonical_device_id
  ),
  model_names AS (
    SELECT COALESCE(jsonb_agg(DISTINCT model ORDER BY model), '[]'::JSONB) AS models
    FROM public.usage_agent_daily rows
    CROSS JOIN LATERAL unnest(rows.models) AS model
    WHERE rows.user_id = p_user_id
      AND rows.date = v_date
      AND rows.device_id = v_canonical_device_id
  ),
  model_costs AS (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object('model', model, 'cost_usd', cost_usd)
        ORDER BY model
      ),
      '[]'::JSONB
    ) AS model_breakdown
    FROM (
      SELECT
        breakdown ->> 'model' AS model,
        sum((breakdown ->> 'cost_usd')::NUMERIC) AS cost_usd
      FROM public.usage_agent_daily rows
      CROSS JOIN LATERAL jsonb_array_elements(rows.model_breakdown) AS breakdown
      WHERE rows.user_id = p_user_id
        AND rows.date = v_date
        AND rows.device_id = v_canonical_device_id
      GROUP BY breakdown ->> 'model'
    ) costs
  )
  INSERT INTO public.device_usage (
    user_id,
    device_id,
    device_name,
    date,
    cost_usd,
    input_tokens,
    output_tokens,
    reasoning_output_tokens,
    cache_creation_tokens,
    cache_read_tokens,
    total_tokens,
    models,
    model_breakdown,
    session_count,
    raw_hash,
    collector_meta,
    updated_at
  )
  SELECT
    p_user_id,
    v_canonical_device_id,
    v_device_name,
    v_date,
    agent_totals.cost_usd,
    agent_totals.input_tokens,
    agent_totals.output_tokens,
    agent_totals.reasoning_output_tokens,
    agent_totals.cache_creation_tokens,
    agent_totals.cache_read_tokens,
    agent_totals.total_tokens,
    model_names.models,
    model_costs.model_breakdown,
    agent_totals.session_count,
    v_content_hash,
    p_collector,
    pg_catalog.now()
  FROM agent_totals, model_names, model_costs
  ON CONFLICT (user_id, date, device_id) DO UPDATE
  SET device_name = COALESCE(EXCLUDED.device_name, public.device_usage.device_name),
      cost_usd = EXCLUDED.cost_usd,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      reasoning_output_tokens = EXCLUDED.reasoning_output_tokens,
      cache_creation_tokens = EXCLUDED.cache_creation_tokens,
      cache_read_tokens = EXCLUDED.cache_read_tokens,
      total_tokens = EXCLUDED.total_tokens,
      models = EXCLUDED.models,
      model_breakdown = EXCLUDED.model_breakdown,
      session_count = EXCLUDED.session_count,
      raw_hash = EXCLUDED.raw_hash,
      collector_meta = EXCLUDED.collector_meta,
      updated_at = pg_catalog.now();

  WITH device_totals AS (
    SELECT
      COALESCE(sum(cost_usd), 0) AS cost_usd,
      COALESCE(sum(input_tokens), 0) AS input_tokens,
      COALESCE(sum(output_tokens), 0) AS output_tokens,
      COALESCE(sum(reasoning_output_tokens), 0) AS reasoning_output_tokens,
      COALESCE(sum(cache_creation_tokens), 0) AS cache_creation_tokens,
      COALESCE(sum(cache_read_tokens), 0) AS cache_read_tokens,
      COALESCE(sum(total_tokens), 0) AS total_tokens,
      count(*)::INTEGER AS device_count
    FROM public.device_usage
    WHERE user_id = p_user_id
      AND date = v_date
  ),
  model_names AS (
    SELECT COALESCE(jsonb_agg(DISTINCT model ORDER BY model), '[]'::JSONB) AS models
    FROM public.device_usage rows
    CROSS JOIN LATERAL jsonb_array_elements_text(
      COALESCE(rows.models, '[]'::JSONB)
    ) AS model
    WHERE rows.user_id = p_user_id
      AND rows.date = v_date
  ),
  model_costs AS (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object('model', model, 'cost_usd', cost_usd)
        ORDER BY model
      ),
      '[]'::JSONB
    ) AS model_breakdown
    FROM (
      SELECT
        breakdown ->> 'model' AS model,
        sum((breakdown ->> 'cost_usd')::NUMERIC) AS cost_usd
      FROM public.device_usage rows
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(rows.model_breakdown, '[]'::JSONB)) AS breakdown
      WHERE rows.user_id = p_user_id
        AND rows.date = v_date
      GROUP BY breakdown ->> 'model'
    ) costs
  )
  INSERT INTO public.daily_usage (
    user_id,
    date,
    cost_usd,
    input_tokens,
    output_tokens,
    reasoning_output_tokens,
    cache_creation_tokens,
    cache_read_tokens,
    total_tokens,
    models,
    model_breakdown,
    session_count,
    is_verified,
    raw_hash,
    collector_meta,
    updated_at
  )
  SELECT
    p_user_id,
    v_date,
    device_totals.cost_usd,
    device_totals.input_tokens,
    device_totals.output_tokens,
    device_totals.reasoning_output_tokens,
    device_totals.cache_creation_tokens,
    device_totals.cache_read_tokens,
    device_totals.total_tokens,
    model_names.models,
    model_costs.model_breakdown,
    device_totals.device_count,
    p_is_verified,
    v_content_hash,
    p_collector,
    pg_catalog.now()
  FROM device_totals, model_names, model_costs
  ON CONFLICT (user_id, date) DO UPDATE
  SET cost_usd = EXCLUDED.cost_usd,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      reasoning_output_tokens = EXCLUDED.reasoning_output_tokens,
      cache_creation_tokens = EXCLUDED.cache_creation_tokens,
      cache_read_tokens = EXCLUDED.cache_read_tokens,
      total_tokens = EXCLUDED.total_tokens,
      models = EXCLUDED.models,
      model_breakdown = EXCLUDED.model_breakdown,
      session_count = EXCLUDED.session_count,
      is_verified = public.daily_usage.is_verified OR EXCLUDED.is_verified,
      raw_hash = EXCLUDED.raw_hash,
      collector_meta = EXCLUDED.collector_meta,
      updated_at = pg_catalog.now()
  RETURNING id, cost_usd
  INTO v_usage_id, v_daily_total;

  INSERT INTO public.posts (
    user_id,
    daily_usage_id,
    title,
    usage_generated_title,
    updated_at
  )
  VALUES (
    p_user_id,
    v_usage_id,
    pg_catalog.to_char(v_date, 'Mon FMDD')
      || CASE
        WHEN v_daily_total > 0
        THEN ', $' || pg_catalog.to_char(v_daily_total, 'FM999999990.00')
        ELSE ''
      END,
    true,
    pg_catalog.now()
  )
  ON CONFLICT (daily_usage_id) DO UPDATE
  SET title = CASE
        WHEN public.posts.usage_generated_title THEN EXCLUDED.title
        ELSE public.posts.title
      END,
      updated_at = pg_catalog.now()
  RETURNING id
  INTO v_post_id;

  SELECT count(*)::INTEGER
  INTO v_device_count
  FROM public.device_usage
  WHERE user_id = p_user_id
    AND date = v_date;

  v_outcome := jsonb_build_object(
    'date', v_date,
    'status', 'committed',
    'result', jsonb_strip_nulls(jsonb_build_object(
      'usage_id', v_usage_id,
      'post_id', v_post_id,
      'action', v_action,
      'previous_cost', v_previous_cost,
      'daily_total', v_daily_total,
      'device_count', v_device_count
    ))
  );

  INSERT INTO public.usage_submission_outcomes (
    user_id,
    request_id,
    date,
    content_hash,
    canonical_payload_hash,
    outcome
  )
  VALUES (
    p_user_id,
    p_request_id,
    v_date,
    v_content_hash,
    p_canonical_payload_hash,
    v_outcome
  );

  RETURN v_outcome;
END;
$function$;
