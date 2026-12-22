-- Existing batches have no trustworthy count. Only new batches start at zero.
ALTER TABLE public.usage_repair_batches ADD COLUMN expected_ledger_count BIGINT;
ALTER TABLE public.usage_repair_batches ALTER COLUMN expected_ledger_count SET DEFAULT 0;

CREATE OR REPLACE FUNCTION public.apply_usage_device_overlap_evidence(
  p_user_id UUID,
  p_candidate_id UUID,
  p_device_ids UUID[],
  p_date DATE,
  p_entry JSONB
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_candidate public.usage_device_reconciliation_candidates%ROWTYPE;
  v_incoming UUID;
  v_other UUID;
  v_other_fingerprint JSONB;
  v_identical BOOLEAN;
  v_overlap DATE[];
  v_divergent DATE[];
  v_status TEXT;
BEGIN
  SELECT *
  INTO v_candidate
  FROM public.usage_device_reconciliation_candidates
  WHERE id = p_candidate_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'merged';
  END IF;
  IF v_candidate.status = 'merged' THEN
    RETURN 'merged';
  END IF;

  SELECT candidate_device
  INTO v_incoming
  FROM unnest(ARRAY[v_candidate.device_id_a, v_candidate.device_id_b]) AS candidate_device
  WHERE candidate_device = ANY(p_device_ids)
    OR candidate_device IN (
      SELECT alias.canonical_device_id
      FROM public.usage_installation_aliases AS alias
      WHERE alias.user_id = p_user_id
        AND alias.device_id = ANY(p_device_ids)
    )
  LIMIT 1;
  IF v_incoming IS NULL THEN
    RETURN v_candidate.status;
  END IF;
  v_other := CASE
    WHEN v_incoming = v_candidate.device_id_a THEN v_candidate.device_id_b
    ELSE v_candidate.device_id_a
  END;

  v_other_fingerprint := public.usage_device_day_token_fingerprint(
    p_user_id, p_date, v_other
  );
  IF v_other_fingerprint IS NULL THEN
    RETURN v_candidate.status;
  END IF;
  v_identical := v_other_fingerprint
    IS NOT DISTINCT FROM public.usage_entry_token_fingerprint(p_entry);

  v_overlap := array_remove(v_candidate.overlap_dates, p_date);
  v_divergent := array_remove(v_candidate.divergent_dates, p_date);
  IF v_identical THEN
    v_overlap := array_append(v_overlap, p_date);
  ELSE
    v_divergent := array_append(v_divergent, p_date);
  END IF;
  SELECT COALESCE(array_agg(day ORDER BY day), '{}') INTO v_overlap
  FROM unnest(v_overlap) AS day;
  SELECT COALESCE(array_agg(day ORDER BY day), '{}') INTO v_divergent
  FROM unnest(v_divergent) AS day;

  v_status := CASE
    WHEN v_candidate.status = 'kept_separate' THEN 'kept_separate'
    WHEN cardinality(v_overlap) >= 2 AND cardinality(v_divergent) = 0
      THEN 'proof_merge'
    ELSE 'ambiguous'
  END;
  UPDATE public.usage_device_reconciliation_candidates
  SET status = v_status,
      overlap_dates = v_overlap,
      divergent_dates = v_divergent,
      proof = jsonb_build_object(
        'algorithm', 'token-overlap-at-submit-v1',
        'identical_overlap_count', cardinality(v_overlap),
        'divergent_overlap_count', cardinality(v_divergent)
      )
  WHERE id = p_candidate_id;

  IF v_status = 'proof_merge' THEN
    BEGIN
      PERFORM pg_catalog.set_config('straude.automatic_device_merge', 'on', true);
      PERFORM public.resolve_usage_device_candidate(
        p_user_id, p_candidate_id, 'merge'
      );
      PERFORM pg_catalog.set_config('straude.automatic_device_merge', '', true);
      RETURN 'merged';
    EXCEPTION
      -- Stored rows on a date this candidate has not seen can still diverge.
      -- Leave the pair for review instead of failing the submit.
      WHEN SQLSTATE '23000' OR SQLSTATE 'P0002' THEN
        UPDATE public.usage_device_reconciliation_candidates
        SET status = 'ambiguous'
        WHERE id = p_candidate_id;
        RETURN 'ambiguous';
    END;
  END IF;
  RETURN v_status;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_usage_device_candidate(
  p_user_id UUID,
  p_candidate_id UUID,
  p_decision TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
DECLARE
  v_candidate public.usage_device_reconciliation_candidates%ROWTYPE;
  v_canonical UUID;
  v_other UUID;
  v_batch UUID;
  v_decision_id UUID;
  v_first_entry BIGINT;
  v_dates DATE[];
  v_owned_batch BOOLEAN := false;
BEGIN
  -- Reconciliation can nest discovery and resolution. Take one maintenance
  -- lock before row locks to avoid inversions; ordinary syncs do not take it.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('usage-reconciliation', 0)
  );
  IF p_decision NOT IN ('merge', 'keep_separate') THEN
    RAISE EXCEPTION 'invalid reconciliation decision' USING ERRCODE = '22023';
  END IF;


  SELECT *
  INTO v_candidate
  FROM public.usage_device_reconciliation_candidates
  WHERE id = p_candidate_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR (
    v_candidate.status NOT IN ('proof_merge', 'ambiguous')
    AND NOT (v_candidate.status = 'kept_separate' AND p_decision = 'merge')
  ) THEN
    RAISE EXCEPTION 'candidate not found or already resolved' USING ERRCODE = 'P0002';
  END IF;

  IF p_decision = 'keep_separate' THEN
    UPDATE public.usage_device_reconciliation_candidates
    SET status = 'kept_separate', resolved_at = now()
    WHERE id = p_candidate_id;
    INSERT INTO public.usage_device_reconciliation_decisions (
      candidate_id, user_id, decision
    ) VALUES (p_candidate_id, p_user_id, p_decision);
    RETURN jsonb_build_object(
      'id', p_candidate_id, 'status', 'kept_separate', 'decision', p_decision
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.usage_installation_aliases
    WHERE user_id = p_user_id
      AND device_id IN (v_candidate.device_id_a, v_candidate.device_id_b)
      AND canonical_device_id NOT IN (v_candidate.device_id_a, v_candidate.device_id_b)
  ) THEN
    RAISE EXCEPTION 'candidate identity already resolved' USING ERRCODE = 'P0002';
  END IF;

  IF pg_catalog.current_setting('straude.automatic_device_merge', true) = 'on'
    AND EXISTS (
      SELECT 1
      FROM public.usage_device_reconciliation_candidates AS kept
      LEFT JOIN public.usage_installation_aliases AS a
        ON a.user_id = kept.user_id AND a.device_id = kept.device_id_a
      LEFT JOIN public.usage_installation_aliases AS b
        ON b.user_id = kept.user_id AND b.device_id = kept.device_id_b
      WHERE kept.user_id = p_user_id AND kept.status = 'kept_separate'
        AND COALESCE(a.canonical_device_id, kept.device_id_a)
          IN (v_candidate.device_id_a, v_candidate.device_id_b)
        AND COALESCE(b.canonical_device_id, kept.device_id_b)
          IN (v_candidate.device_id_a, v_candidate.device_id_b)
        AND COALESCE(a.canonical_device_id, kept.device_id_a)
          <> COALESCE(b.canonical_device_id, kept.device_id_b)
    ) THEN
    RAISE EXCEPTION 'Device groups were kept separate' USING ERRCODE = '23000';
  END IF;

  SELECT alias.canonical_device_id
  INTO v_canonical
  FROM public.usage_installation_aliases AS alias
  WHERE alias.user_id = p_user_id
    AND alias.canonical_device_id IN (v_candidate.device_id_a, v_candidate.device_id_b)
  ORDER BY alias.created_at, alias.canonical_device_id
  LIMIT 1;
  v_canonical := COALESCE(v_canonical, v_candidate.device_id_a);
  v_other := CASE
    WHEN v_canonical = v_candidate.device_id_a
      THEN v_candidate.device_id_b
    ELSE v_candidate.device_id_a
  END;

  -- Pending candidates quarantine both devices from new submissions. Lock the
  -- existing rows before checking proof, and reject before changing any alias
  -- or ledger: one identity cannot retain divergent copies of the same date.
  PERFORM 1 FROM public.usage_agent_daily
  WHERE user_id = p_user_id AND device_id IN (v_canonical, v_other)
  ORDER BY date, device_id, agent FOR UPDATE;
  PERFORM 1 FROM public.device_usage
  WHERE user_id = p_user_id AND device_id IN (v_canonical, v_other)
  ORDER BY date, device_id FOR UPDATE;

  -- Token counts decide whether two devices hold the same usage. Prices and
  -- collector metadata may differ between installations of the same data.
  IF EXISTS (
    SELECT 1
    FROM public.device_usage AS canonical
    JOIN public.device_usage AS other
      ON other.user_id = canonical.user_id AND other.date = canonical.date
      AND other.device_id = v_other
    WHERE canonical.user_id = p_user_id AND canonical.device_id = v_canonical
      AND (
        public.usage_device_day_token_fingerprint(p_user_id, canonical.date, v_canonical)
          IS DISTINCT FROM
        public.usage_device_day_token_fingerprint(p_user_id, canonical.date, v_other)
        OR public.usage_device_day_token_fingerprint(p_user_id, canonical.date, v_canonical) IS NULL
        OR jsonb_build_array(
          canonical.input_tokens, canonical.output_tokens,
          canonical.reasoning_output_tokens, canonical.cache_creation_tokens,
          canonical.cache_read_tokens, canonical.total_tokens
        ) IS DISTINCT FROM jsonb_build_array(
          other.input_tokens, other.output_tokens,
          other.reasoning_output_tokens, other.cache_creation_tokens,
          other.cache_read_tokens, other.total_tokens
        )
      )
  ) THEN
    RAISE EXCEPTION 'Devices have divergent overlapping usage; keep them separate'
      USING ERRCODE = '23000';
  END IF;

  v_batch := NULLIF(
    pg_catalog.current_setting('straude.usage_repair_batch_id', true), ''
  )::UUID;
  IF v_batch IS NULL THEN
    INSERT INTO public.usage_repair_batches(reason, status)
    VALUES ('manual device reconciliation ' || p_candidate_id::TEXT, 'running')
    RETURNING id INTO v_batch;
    v_owned_batch := true;
  END IF;

  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row
  )
  VALUES (
    v_batch,
    p_user_id,
    'device reconciliation state',
    'usage_device_reconciliation_candidates',
    jsonb_build_object('id', v_candidate.id),
    to_jsonb(v_candidate)
  ) RETURNING id INTO v_first_entry;

  SELECT array_agg(DISTINCT date) INTO v_dates
  FROM public.device_usage
  WHERE user_id = p_user_id AND device_id IN (v_canonical, v_other);

  -- Lock the source rows as we record them so a concurrent edit cannot
  -- become part of the repair's after-image and be lost on rollback.
  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row
  )
  SELECT
    v_batch, p_user_id, 'manual device merge', 'usage_installation_aliases',
    jsonb_build_object('device_id', alias.device_id), to_jsonb(alias)
  FROM public.usage_installation_aliases AS alias
  WHERE alias.user_id = p_user_id
    AND alias.canonical_device_id IN (v_candidate.device_id_a, v_candidate.device_id_b)
  FOR UPDATE OF alias;

  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row
  )
  SELECT
    v_batch, p_user_id, 'manual device merge', 'usage_agent_daily',
    jsonb_build_object(
      'user_id', rows.user_id, 'date', rows.date,
      'device_id', rows.device_id, 'agent', rows.agent
    ),
    to_jsonb(rows)
  FROM public.usage_agent_daily AS rows
  WHERE rows.user_id = p_user_id
    AND rows.device_id IN (v_candidate.device_id_a, v_candidate.device_id_b);

  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row
  )
  SELECT
    v_batch, p_user_id, 'manual device merge', 'device_usage',
    jsonb_build_object(
      'user_id', rows.user_id, 'date', rows.date, 'device_id', rows.device_id
    ),
    to_jsonb(rows)
  FROM public.device_usage AS rows
  WHERE rows.user_id = p_user_id
    AND rows.device_id IN (v_candidate.device_id_a, v_candidate.device_id_b);

  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row
  )
  SELECT
    v_batch, p_user_id, 'recompute daily aggregate', 'daily_usage',
    jsonb_build_object('user_id', daily.user_id, 'date', daily.date),
    to_jsonb(daily)
  FROM public.daily_usage AS daily
  WHERE daily.user_id = p_user_id
    AND daily.date = ANY(v_dates)
  FOR UPDATE OF daily;

  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row
  )
  SELECT
    v_batch, p_user_id, 'generated post title', 'posts',
    jsonb_build_object('id', post.id), to_jsonb(post)
  FROM public.posts AS post
  JOIN public.daily_usage AS daily ON daily.id = post.daily_usage_id
  WHERE daily.user_id = p_user_id
    AND post.usage_generated_title
    AND daily.date = ANY(v_dates)
  FOR UPDATE OF post;

  UPDATE public.usage_installation_aliases
  SET canonical_device_id = v_canonical, updated_at = now()
  WHERE user_id = p_user_id
    AND canonical_device_id IN (v_candidate.device_id_a, v_candidate.device_id_b);

  DELETE FROM public.usage_agent_daily AS duplicate
  USING public.usage_agent_daily AS canonical
  WHERE duplicate.user_id = p_user_id
    AND duplicate.device_id = v_other
    AND canonical.user_id = duplicate.user_id
    AND canonical.date = duplicate.date
    AND canonical.device_id = v_canonical
    AND canonical.agent = duplicate.agent
    AND canonical.input_tokens = duplicate.input_tokens
    AND canonical.output_tokens = duplicate.output_tokens
    AND canonical.reasoning_output_tokens = duplicate.reasoning_output_tokens
    AND canonical.cache_creation_tokens = duplicate.cache_creation_tokens
    AND canonical.cache_read_tokens = duplicate.cache_read_tokens
    AND canonical.total_tokens = duplicate.total_tokens;
  UPDATE public.usage_agent_daily AS rows
  SET device_id = v_canonical, updated_at = now()
  WHERE rows.user_id = p_user_id
    AND rows.device_id = v_other
    AND NOT EXISTS (
      SELECT 1
      FROM public.usage_agent_daily AS canonical
      WHERE canonical.user_id = rows.user_id
        AND canonical.date = rows.date
        AND canonical.device_id = v_canonical
        AND canonical.agent = rows.agent
    );

  DELETE FROM public.device_usage AS duplicate
  USING public.device_usage AS canonical
  WHERE duplicate.user_id = p_user_id
    AND duplicate.device_id = v_other
    AND canonical.user_id = duplicate.user_id
    AND canonical.date = duplicate.date
    AND canonical.device_id = v_canonical
    AND canonical.input_tokens = duplicate.input_tokens
    AND canonical.output_tokens = duplicate.output_tokens
    AND canonical.reasoning_output_tokens = duplicate.reasoning_output_tokens
    AND canonical.cache_creation_tokens = duplicate.cache_creation_tokens
    AND canonical.cache_read_tokens = duplicate.cache_read_tokens
    AND canonical.total_tokens = duplicate.total_tokens;
  UPDATE public.device_usage AS rows
  SET device_id = v_canonical, updated_at = now()
  WHERE rows.user_id = p_user_id
    AND rows.device_id = v_other
    AND NOT EXISTS (
      SELECT 1
      FROM public.device_usage AS canonical
      WHERE canonical.user_id = rows.user_id
        AND canonical.date = rows.date
        AND canonical.device_id = v_canonical
    );

  WITH affected AS (
    SELECT * FROM public.device_usage WHERE user_id = p_user_id AND date = ANY(v_dates)
  ),
  totals AS (
    SELECT
      user_id, date,
      sum(cost_usd) AS cost_usd,
      sum(input_tokens) AS input_tokens,
      sum(output_tokens) AS output_tokens,
      sum(reasoning_output_tokens) AS reasoning_output_tokens,
      sum(cache_creation_tokens) AS cache_creation_tokens,
      sum(cache_read_tokens) AS cache_read_tokens,
      sum(total_tokens) AS total_tokens,
      sum(session_count)::INTEGER AS session_count,
      bool_or(COALESCE((collector_meta ->> 'is_verified')::BOOLEAN, false))
        AS collector_verified
    FROM affected
    GROUP BY user_id, date
  ),
  model_names AS (
    SELECT
      rows.user_id,
      rows.date,
      COALESCE(jsonb_agg(DISTINCT model ORDER BY model), '[]'::JSONB) AS models
    FROM affected AS rows
    CROSS JOIN LATERAL jsonb_array_elements_text(
      COALESCE(rows.models, '[]'::JSONB)
    ) AS model
    GROUP BY rows.user_id, rows.date
  ),
  model_costs AS (
    SELECT
      costs.user_id,
      costs.date,
      COALESCE(jsonb_agg(
        jsonb_build_object('model', costs.model, 'cost_usd', costs.cost_usd)
        ORDER BY costs.model
      ), '[]'::JSONB) AS model_breakdown
    FROM (
      SELECT
        source.user_id,
        source.date,
        breakdown ->> 'model' AS model,
        sum((breakdown ->> 'cost_usd')::NUMERIC) AS cost_usd
      FROM affected AS source
      CROSS JOIN LATERAL jsonb_array_elements(
        COALESCE(source.model_breakdown, '[]'::JSONB)
      ) AS breakdown
      GROUP BY source.user_id, source.date, breakdown ->> 'model'
    ) AS costs
    GROUP BY costs.user_id, costs.date
  )
  UPDATE public.daily_usage AS daily
  SET cost_usd = totals.cost_usd,
      input_tokens = totals.input_tokens,
      output_tokens = totals.output_tokens,
      reasoning_output_tokens = totals.reasoning_output_tokens,
      cache_creation_tokens = totals.cache_creation_tokens,
      cache_read_tokens = totals.cache_read_tokens,
      total_tokens = totals.total_tokens,
      models = COALESCE(model_names.models, '[]'::JSONB),
      model_breakdown = COALESCE(model_costs.model_breakdown, '[]'::JSONB),
      session_count = totals.session_count,
      is_verified = daily.is_verified OR totals.collector_verified,
      updated_at = now()
  FROM totals
  LEFT JOIN model_names USING (user_id, date)
  LEFT JOIN model_costs USING (user_id, date)
  WHERE daily.user_id = totals.user_id
    AND daily.date = totals.date
    AND (daily.cost_usd, daily.input_tokens, daily.output_tokens, daily.reasoning_output_tokens,
         daily.cache_creation_tokens, daily.cache_read_tokens, daily.total_tokens,
         daily.models, daily.model_breakdown, daily.session_count, daily.is_verified)
      IS DISTINCT FROM
        (totals.cost_usd, totals.input_tokens, totals.output_tokens, totals.reasoning_output_tokens,
         totals.cache_creation_tokens, totals.cache_read_tokens, totals.total_tokens,
         COALESCE(model_names.models, '[]'::JSONB), COALESCE(model_costs.model_breakdown, '[]'::JSONB),
         totals.session_count, daily.is_verified OR totals.collector_verified);

  WITH titles AS (
    SELECT daily.id, pg_catalog.to_char(daily.date, 'Mon FMDD')
        || CASE
          WHEN daily.cost_usd > 0
          THEN ', $' || pg_catalog.to_char(daily.cost_usd, 'FM999999990.00')
          ELSE ''
        END AS title
    FROM public.daily_usage AS daily
    WHERE daily.user_id = p_user_id AND daily.date = ANY(v_dates)
  )
  UPDATE public.posts AS post
  SET title = titles.title, updated_at = now()
  FROM titles
  WHERE post.daily_usage_id = titles.id AND post.usage_generated_title
    AND post.title IS DISTINCT FROM titles.title
    AND EXISTS (
      SELECT 1 FROM public.usage_corrections_ledger AS ledger
      WHERE ledger.batch_id = v_batch AND ledger.id >= v_first_entry
        AND ledger.table_name = 'posts'
        AND (ledger.row_key ->> 'id')::UUID = post.id
    );

  UPDATE public.usage_corrections_ledger AS ledger
  SET after_row = CASE ledger.table_name
    WHEN 'usage_installation_aliases' THEN (
      SELECT to_jsonb(alias)
      FROM public.usage_installation_aliases AS alias
      WHERE alias.user_id = ledger.user_id
        AND alias.device_id = (ledger.row_key ->> 'device_id')::UUID
    )
    WHEN 'usage_agent_daily' THEN (
      SELECT to_jsonb(rows)
      FROM public.usage_agent_daily AS rows
      WHERE rows.user_id = (ledger.row_key ->> 'user_id')::UUID
        AND rows.date = (ledger.row_key ->> 'date')::DATE
        AND rows.agent = ledger.row_key ->> 'agent'
        AND rows.device_id = v_canonical
    )
    WHEN 'device_usage' THEN (
      SELECT to_jsonb(rows)
      FROM public.device_usage AS rows
      WHERE rows.user_id = (ledger.row_key ->> 'user_id')::UUID
        AND rows.date = (ledger.row_key ->> 'date')::DATE
        AND rows.device_id = v_canonical
    )
    WHEN 'daily_usage' THEN (
      SELECT to_jsonb(daily)
      FROM public.daily_usage AS daily
      WHERE daily.user_id = (ledger.row_key ->> 'user_id')::UUID
        AND daily.date = (ledger.row_key ->> 'date')::DATE
    )
    WHEN 'posts' THEN (
      SELECT to_jsonb(post)
      FROM public.posts AS post
      WHERE post.id = (ledger.row_key ->> 'id')::UUID
    )
  END
  WHERE ledger.batch_id = v_batch AND ledger.id >= v_first_entry;

  INSERT INTO public.usage_device_reconciliation_decisions (
    candidate_id, user_id, decision, canonical_device_id
  ) VALUES (p_candidate_id, p_user_id, p_decision, v_canonical)
  RETURNING id INTO v_decision_id;
  UPDATE public.usage_device_reconciliation_candidates
  SET status = 'merged', resolved_at = now()
  WHERE id = p_candidate_id;
  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, after_row
  )
  SELECT
    v_batch, p_user_id, 'device reconciliation decision',
    'usage_device_reconciliation_decisions',
    jsonb_build_object('id', recorded.id),
    to_jsonb(recorded)
  FROM public.usage_device_reconciliation_decisions AS recorded
  WHERE recorded.id = v_decision_id;
  UPDATE public.usage_corrections_ledger AS ledger
  SET after_row = to_jsonb(candidate)
  FROM public.usage_device_reconciliation_candidates AS candidate
  WHERE ledger.batch_id = v_batch AND ledger.id >= v_first_entry
    AND ledger.table_name = 'usage_device_reconciliation_candidates'
    AND candidate.id = (ledger.row_key ->> 'id')::UUID;
  IF v_owned_batch THEN
    UPDATE public.usage_repair_batches
    SET status = 'completed', processed_count = 1,
        expected_ledger_count = (SELECT count(*) FROM public.usage_corrections_ledger WHERE batch_id = v_batch),
        updated_at = now(), completed_at = now()
    WHERE id = v_batch;
  END IF;

  PERFORM public.recalculate_user_level(p_user_id);

  RETURN jsonb_build_object(
    'id', p_candidate_id,
    'status', 'merged',
    'decision', p_decision,
    'canonical_device_id', v_canonical,
    'repair_batch_id', v_batch
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.run_usage_repair_batch(
  p_batch_id UUID,
  p_limit INTEGER DEFAULT 25
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
DECLARE
  v_batch public.usage_repair_batches%ROWTYPE;
  v_candidate RECORD;
  v_processed INTEGER := 0;
  v_previous_entry BIGINT;
  v_scanned INTEGER := 0;
  v_users UUID[] := '{}';
  v_merged BOOLEAN;
BEGIN
  -- Reconciliation can nest discovery and resolution. Take one maintenance
  -- lock before row locks to avoid inversions; ordinary syncs do not take it.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('usage-reconciliation', 0)
  );
  IF p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'invalid repair batch limit' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_batch
  FROM public.usage_repair_batches
  WHERE id = p_batch_id
  FOR UPDATE;
  IF NOT FOUND OR v_batch.status IN ('completed', 'rolled_back') THEN
    RAISE EXCEPTION 'repair batch is not runnable' USING ERRCODE = '55000';
  END IF;
  -- Count only new entries so deletion between pages cannot reset the expectation.
  SELECT COALESCE(max(id), 0) INTO v_previous_entry
  FROM public.usage_corrections_ledger WHERE batch_id = p_batch_id;

  UPDATE public.usage_repair_batches
  SET status = 'running', updated_at = now()
  WHERE id = p_batch_id;
  PERFORM public.discover_usage_device_candidates(NULL);
  PERFORM pg_catalog.set_config(
    'straude.usage_repair_batch_id', p_batch_id::TEXT, true
  );

  FOR v_candidate IN
    SELECT id, user_id
    FROM public.usage_device_reconciliation_candidates
    WHERE status = 'proof_merge'
      AND (v_batch.cursor_candidate_id IS NULL OR id > v_batch.cursor_candidate_id)
    ORDER BY id
    LIMIT p_limit
  LOOP
    v_scanned := v_scanned + 1;
    v_users := array_append(v_users, v_candidate.user_id);
    v_merged := false;
    -- The cursor predates earlier merges. Only the current canonical pair
    -- can supply proof. Never transfer a stale pair's proof to another pair.
    IF EXISTS (
      SELECT 1 FROM public.usage_device_reconciliation_candidates AS c
      WHERE c.id = v_candidate.id AND c.status = 'proof_merge'
        AND NOT EXISTS (
          SELECT 1 FROM public.usage_installation_aliases AS a
          WHERE a.user_id = c.user_id AND a.device_id IN (c.device_id_a, c.device_id_b)
            AND a.device_id <> a.canonical_device_id
        )
      FOR UPDATE OF c
    ) THEN
      BEGIN
        PERFORM pg_catalog.set_config('straude.automatic_device_merge', 'on', true);
        PERFORM public.resolve_usage_device_candidate(
          v_candidate.user_id, v_candidate.id, 'merge'
        );
        PERFORM pg_catalog.set_config('straude.automatic_device_merge', '', true);
        v_merged := true;
        v_processed := v_processed + 1;
      EXCEPTION WHEN SQLSTATE '23000' THEN
        IF SQLSTATE <> '23000' THEN RAISE; END IF;
        -- A previous merge exposed divergent usage or a separation decision.
        NULL;
      END;
    END IF;
    UPDATE public.usage_repair_batches
    SET cursor_candidate_id = v_candidate.id,
        processed_count = processed_count + v_merged::INTEGER,
        updated_at = now()
    WHERE id = p_batch_id;
  END LOOP;

  -- A stale pair may have been scanned before the merge that resolved it,
  -- including on an earlier page. Record the transition without inventing a decision.
  WITH separated AS (
    SELECT k.user_id, a.canonical_device_id AS left_id, b.canonical_device_id AS right_id
    FROM public.usage_device_reconciliation_candidates AS k
    JOIN public.usage_installation_aliases AS a
      ON a.user_id = k.user_id AND a.device_id = k.device_id_a
    JOIN public.usage_installation_aliases AS b
      ON b.user_id = k.user_id AND b.device_id = k.device_id_b
    WHERE k.user_id = ANY(v_users) AND k.status = 'kept_separate'
  ), consolidated AS (
    SELECT c.id, to_jsonb(c) AS before_row,
      CASE WHEN a.canonical_device_id = b.canonical_device_id
        THEN 'merged' ELSE 'kept_separate' END AS new_status
    FROM public.usage_device_reconciliation_candidates AS c
    JOIN public.usage_installation_aliases AS a
      ON a.user_id = c.user_id AND a.device_id = c.device_id_a
    JOIN public.usage_installation_aliases AS b
      ON b.user_id = c.user_id AND b.device_id = c.device_id_b
    WHERE c.user_id = ANY(v_users) AND c.status IN ('proof_merge', 'ambiguous')
      AND (a.canonical_device_id = b.canonical_device_id OR EXISTS (
        SELECT 1 FROM separated s WHERE s.user_id = c.user_id
          AND (a.canonical_device_id, b.canonical_device_id) IN (
            (s.left_id, s.right_id), (s.right_id, s.left_id)
          )
      ))
    FOR UPDATE OF c
  ), retired AS (
    UPDATE public.usage_device_reconciliation_candidates AS c
    SET status = consolidated.new_status, resolved_at = now()
    FROM consolidated WHERE c.id = consolidated.id
    RETURNING c.id, c.user_id, consolidated.before_row, to_jsonb(c) AS after_row
  )
  INSERT INTO public.usage_corrections_ledger (
    batch_id, user_id, reason, table_name, row_key, before_row, after_row
  )
  SELECT p_batch_id, user_id, 'device reconciliation state',
    'usage_device_reconciliation_candidates', jsonb_build_object('id', id), before_row, after_row
  FROM retired;

  IF v_scanned < p_limit THEN
    WITH derived AS (
      SELECT
        devices.user_id,
        devices.date,
        sum(devices.cost_usd) AS cost_usd,
        sum(devices.input_tokens) AS input_tokens,
        sum(devices.output_tokens) AS output_tokens,
        sum(devices.reasoning_output_tokens) AS reasoning_output_tokens,
        sum(devices.cache_creation_tokens) AS cache_creation_tokens,
        sum(devices.cache_read_tokens) AS cache_read_tokens,
        sum(devices.total_tokens) AS total_tokens,
        sum(devices.session_count)::INTEGER AS session_count,
        COALESCE((
          SELECT jsonb_agg(DISTINCT model ORDER BY model)
          FROM public.device_usage AS model_rows
          CROSS JOIN LATERAL jsonb_array_elements_text(
            COALESCE(model_rows.models, '[]'::JSONB)
          ) AS model
          WHERE model_rows.user_id = devices.user_id
            AND model_rows.date = devices.date
        ), '[]'::JSONB) AS models,
        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'model', costs.model, 'cost_usd', costs.cost_usd
            ) ORDER BY costs.model
          )
          FROM (
            SELECT
              breakdown ->> 'model' AS model,
              sum((breakdown ->> 'cost_usd')::NUMERIC) AS cost_usd
            FROM public.device_usage AS cost_rows
            CROSS JOIN LATERAL jsonb_array_elements(
              COALESCE(cost_rows.model_breakdown, '[]'::JSONB)
            ) AS breakdown
            WHERE cost_rows.user_id = devices.user_id
              AND cost_rows.date = devices.date
            GROUP BY breakdown ->> 'model'
          ) AS costs
        ), '[]'::JSONB) AS model_breakdown
      FROM public.device_usage AS devices
      GROUP BY devices.user_id, devices.date
    )
    INSERT INTO public.usage_corrections_ledger (
      batch_id, user_id, reason, table_name, row_key, before_row
    )
    SELECT
      p_batch_id,
      daily.user_id,
      'aggregate mismatch repair',
      'daily_usage',
      jsonb_build_object('user_id', daily.user_id, 'date', daily.date),
      to_jsonb(daily)
    FROM public.daily_usage AS daily
    JOIN derived
      ON derived.user_id = daily.user_id AND derived.date = daily.date
    WHERE jsonb_build_array(
      daily.cost_usd, daily.input_tokens, daily.output_tokens,
      daily.reasoning_output_tokens, daily.cache_creation_tokens,
      daily.cache_read_tokens, daily.total_tokens, daily.session_count,
      daily.models, daily.model_breakdown
    ) IS DISTINCT FROM jsonb_build_array(
      derived.cost_usd, derived.input_tokens, derived.output_tokens,
      derived.reasoning_output_tokens, derived.cache_creation_tokens,
      derived.cache_read_tokens, derived.total_tokens, derived.session_count,
      derived.models, derived.model_breakdown
    )
    FOR UPDATE OF daily;

    INSERT INTO public.usage_corrections_ledger (
      batch_id, user_id, reason, table_name, row_key, before_row
    )
    SELECT
      p_batch_id,
      daily.user_id,
      'aggregate mismatch generated title',
      'posts',
      jsonb_build_object('id', post.id),
      to_jsonb(post)
    FROM public.posts AS post
    JOIN public.daily_usage AS daily ON daily.id = post.daily_usage_id
    WHERE post.usage_generated_title
      AND EXISTS (
        SELECT 1
        FROM public.usage_corrections_ledger AS ledger
        WHERE ledger.batch_id = p_batch_id
          AND ledger.table_name = 'daily_usage'
          AND ledger.reason = 'aggregate mismatch repair'
          AND (ledger.row_key ->> 'user_id')::UUID = daily.user_id
          AND (ledger.row_key ->> 'date')::DATE = daily.date
      )
    FOR UPDATE OF post;

    WITH derived AS (
      SELECT
        devices.user_id,
        devices.date,
        sum(devices.cost_usd) AS cost_usd,
        sum(devices.input_tokens) AS input_tokens,
        sum(devices.output_tokens) AS output_tokens,
        sum(devices.reasoning_output_tokens) AS reasoning_output_tokens,
        sum(devices.cache_creation_tokens) AS cache_creation_tokens,
        sum(devices.cache_read_tokens) AS cache_read_tokens,
        sum(devices.total_tokens) AS total_tokens,
        sum(devices.session_count)::INTEGER AS session_count,
        COALESCE((
          SELECT jsonb_agg(DISTINCT model ORDER BY model)
          FROM public.device_usage AS model_rows
          CROSS JOIN LATERAL jsonb_array_elements_text(
            COALESCE(model_rows.models, '[]'::JSONB)
          ) AS model
          WHERE model_rows.user_id = devices.user_id
            AND model_rows.date = devices.date
        ), '[]'::JSONB) AS models,
        COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'model', costs.model, 'cost_usd', costs.cost_usd
            ) ORDER BY costs.model
          )
          FROM (
            SELECT
              breakdown ->> 'model' AS model,
              sum((breakdown ->> 'cost_usd')::NUMERIC) AS cost_usd
            FROM public.device_usage AS cost_rows
            CROSS JOIN LATERAL jsonb_array_elements(
              COALESCE(cost_rows.model_breakdown, '[]'::JSONB)
            ) AS breakdown
            WHERE cost_rows.user_id = devices.user_id
              AND cost_rows.date = devices.date
            GROUP BY breakdown ->> 'model'
          ) AS costs
        ), '[]'::JSONB) AS model_breakdown
      FROM public.device_usage AS devices
      GROUP BY devices.user_id, devices.date
    )
    UPDATE public.daily_usage AS daily
    SET cost_usd = derived.cost_usd,
        input_tokens = derived.input_tokens,
        output_tokens = derived.output_tokens,
        reasoning_output_tokens = derived.reasoning_output_tokens,
        cache_creation_tokens = derived.cache_creation_tokens,
        cache_read_tokens = derived.cache_read_tokens,
        total_tokens = derived.total_tokens,
        models = derived.models,
        model_breakdown = derived.model_breakdown,
        session_count = derived.session_count,
        updated_at = now()
    FROM derived
    WHERE daily.user_id = derived.user_id
      AND daily.date = derived.date
      AND EXISTS (
        SELECT 1 FROM public.usage_corrections_ledger AS ledger
        WHERE ledger.batch_id = p_batch_id
          AND ledger.table_name = 'daily_usage'
          AND ledger.reason = 'aggregate mismatch repair'
          AND (ledger.row_key ->> 'user_id')::UUID = daily.user_id
          AND (ledger.row_key ->> 'date')::DATE = daily.date
      );

    UPDATE public.posts AS post
    SET title = pg_catalog.to_char(daily.date, 'Mon FMDD')
          || CASE
            WHEN daily.cost_usd > 0
            THEN ', $' || pg_catalog.to_char(daily.cost_usd, 'FM999999990.00')
            ELSE ''
          END,
        updated_at = now()
    FROM public.daily_usage AS daily
    WHERE post.daily_usage_id = daily.id
      AND post.usage_generated_title
      AND EXISTS (
        SELECT 1 FROM public.usage_corrections_ledger AS ledger
        WHERE ledger.batch_id = p_batch_id
          AND ledger.table_name = 'posts'
          AND ledger.reason = 'aggregate mismatch generated title'
          AND (ledger.row_key ->> 'id')::UUID = post.id
      );

    UPDATE public.usage_corrections_ledger AS ledger
    SET after_row = CASE ledger.table_name
      WHEN 'daily_usage' THEN (
        SELECT to_jsonb(daily)
        FROM public.daily_usage AS daily
        WHERE daily.user_id = (ledger.row_key ->> 'user_id')::UUID
          AND daily.date = (ledger.row_key ->> 'date')::DATE
      )
      WHEN 'posts' THEN (
        SELECT to_jsonb(post)
        FROM public.posts AS post
        WHERE post.id = (ledger.row_key ->> 'id')::UUID
      )
    END
    WHERE ledger.batch_id = p_batch_id
      AND ledger.reason IN (
        'aggregate mismatch repair',
        'aggregate mismatch generated title'
      );

    FOR v_candidate IN
      SELECT DISTINCT user_id
      FROM public.usage_corrections_ledger
      WHERE batch_id = p_batch_id
        AND reason = 'aggregate mismatch repair'
    LOOP
      PERFORM public.recalculate_user_level(v_candidate.user_id);
    END LOOP;
  END IF;

  PERFORM pg_catalog.set_config('straude.usage_repair_batch_id', '', true);

  UPDATE public.usage_repair_batches
  SET status = CASE
        WHEN v_scanned < p_limit THEN 'completed'
        ELSE 'running'
      END,
      expected_ledger_count = expected_ledger_count + (
        SELECT count(*) FROM public.usage_corrections_ledger
        WHERE batch_id = p_batch_id AND id > v_previous_entry
      ),
      completed_at = CASE WHEN v_scanned < p_limit THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = p_batch_id;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'processed', v_processed,
    'complete', v_scanned < p_limit
  );
END;
$function$;
