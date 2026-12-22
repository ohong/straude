-- Apply after 090300 (sync locks) and 090600 (per-merge evidence), before running repairs or rollbacks.
-- Normalize timestamp offsets. Update triggers refresh updated_at on restore,
-- so a timestamp-only change must not block the preceding batch.
CREATE OR REPLACE FUNCTION public.usage_repair_evidence_utc(p_row JSONB)
RETURNS JSONB
LANGUAGE sql STABLE STRICT SECURITY INVOKER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
  SELECT COALESCE(jsonb_object_agg(key, CASE
    WHEN key IN ('created_at', 'resolved_at') AND jsonb_typeof(value) = 'string'
      THEN to_jsonb((value #>> '{}')::timestamptz)
    ELSE value END), '{}'::jsonb)
  FROM jsonb_each(p_row) WHERE key <> 'updated_at'
$function$;
REVOKE ALL ON FUNCTION public.usage_repair_evidence_utc(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_repair_evidence_utc(JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.rollback_usage_repair_batch(p_batch_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
SET timezone = 'UTC'
AS $function$
DECLARE
  v_entry RECORD;
  v_current JSONB;
  v_expected JSONB;
  v_expected_count BIGINT;
  v_restored INTEGER := 0;
BEGIN
  -- Reconciliation can nest discovery and resolution. Take one maintenance
  -- lock before row locks to avoid inversions; ordinary syncs do not take it.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('usage-reconciliation', 0)
  );
  SELECT expected_ledger_count INTO v_expected_count
  FROM public.usage_repair_batches
  WHERE id = p_batch_id AND status = 'completed'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'repair batch is not rollbackable' USING ERRCODE = '55000';
  END IF;

  IF v_expected_count IS NULL THEN
    RAISE EXCEPTION 'Cannot verify repair evidence for a batch without a recorded count'
      USING ERRCODE = '55000';
  END IF;

  -- Exclude new syncs (including inserts at vacated keys) and deletion.
  -- Do not wait here for a sync that may itself need the maintenance lock.
  PERFORM FROM public.users
  WHERE id IN (SELECT user_id FROM public.usage_corrections_ledger WHERE batch_id = p_batch_id)
  ORDER BY id FOR UPDATE NOWAIT;

  IF v_expected_count <> (
    SELECT count(*) FROM public.usage_corrections_ledger WHERE batch_id = p_batch_id
  ) THEN
    RAISE EXCEPTION 'Incomplete repair evidence for batch %', p_batch_id USING ERRCODE = '55000';
  END IF;

  -- A day or post can be touched by several merges. Each intermediate
  -- after-image must match the next before-image, and the last must be live.
  FOR v_entry IN
    SELECT l.*, lead(before_row) OVER (
      PARTITION BY user_id, table_name, row_key ORDER BY id
    ) AS next_before
    FROM public.usage_corrections_ledger l WHERE batch_id = p_batch_id
      AND table_name NOT IN ('usage_agent_daily', 'device_usage')
    ORDER BY id
  LOOP
    v_expected := v_entry.after_row;
    IF jsonb_typeof(v_expected) IS DISTINCT FROM 'object' OR (v_entry.before_row IS NULL
        AND v_entry.table_name <> 'usage_device_reconciliation_decisions') THEN
      RAISE EXCEPTION 'Missing repair evidence at ledger entry %', v_entry.id USING ERRCODE = '55000';
    END IF;
    IF v_entry.next_before IS NOT NULL THEN
      v_current := v_entry.next_before;
    ELSE
      CASE v_entry.table_name
        WHEN 'posts' THEN
          SELECT to_jsonb(r) INTO v_current FROM public.posts r
          WHERE id = (v_expected ->> 'id')::UUID FOR UPDATE;
        WHEN 'daily_usage' THEN
          SELECT to_jsonb(r) INTO v_current FROM public.daily_usage r
          WHERE id = (v_expected ->> 'id')::UUID FOR UPDATE;
        WHEN 'usage_device_reconciliation_candidates' THEN
          SELECT to_jsonb(r) INTO v_current FROM public.usage_device_reconciliation_candidates r
          WHERE id = (v_expected ->> 'id')::UUID FOR UPDATE;
        WHEN 'usage_device_reconciliation_decisions' THEN
          DELETE FROM public.usage_device_reconciliation_decisions r
          WHERE id = (v_entry.row_key ->> 'id')::UUID
          RETURNING to_jsonb(r) INTO v_current;
          v_restored := v_restored + 1;
        WHEN 'usage_installation_aliases' THEN
          SELECT to_jsonb(r) INTO v_current FROM public.usage_installation_aliases r
          WHERE user_id = v_entry.user_id AND device_id = (v_expected ->> 'device_id')::UUID
          FOR UPDATE;
      END CASE;
    END IF;
    IF v_current IS DISTINCT FROM v_expected
      AND public.usage_repair_evidence_utc(v_current)
        IS DISTINCT FROM public.usage_repair_evidence_utc(v_expected) THEN
      RAISE EXCEPTION 'Rollback conflict in % at ledger entry %', v_entry.table_name, v_entry.id
        USING ERRCODE = '55000';
    END IF;
  END LOOP;

  -- Undo merges in reverse order. Two inputs can share one surviving row,
  -- and that survivor can be an input to the next merge in this batch.
  FOR v_entry IN
    WITH entries AS (
      SELECT l.*, max(id) FILTER (WHERE table_name = 'usage_device_reconciliation_candidates')
        OVER (ORDER BY id) AS merge_id
      FROM public.usage_corrections_ledger l WHERE batch_id = p_batch_id
    )
    SELECT entries.*, row_number() OVER (
      PARTITION BY merge_id, table_name, after_row ORDER BY id DESC
    ) AS copy_number
    FROM entries WHERE table_name IN ('usage_agent_daily', 'device_usage')
    ORDER BY id DESC
  LOOP
    v_expected := v_entry.after_row;
    IF v_expected IS NULL OR v_entry.before_row IS NULL THEN
      RAISE EXCEPTION 'Missing repair evidence at ledger entry %', v_entry.id USING ERRCODE = '55000';
    END IF;
    IF v_entry.copy_number = 1 THEN
      IF v_entry.table_name = 'usage_agent_daily' THEN
        DELETE FROM public.usage_agent_daily r
        WHERE user_id = v_entry.user_id AND date = (v_expected ->> 'date')::DATE
          AND device_id = (v_expected ->> 'device_id')::UUID
          AND agent = v_expected ->> 'agent'
        RETURNING to_jsonb(r) INTO v_current;
      ELSE
        DELETE FROM public.device_usage r
        WHERE user_id = v_entry.user_id AND date = (v_expected ->> 'date')::DATE
          AND device_id = (v_expected ->> 'device_id')::UUID
        RETURNING to_jsonb(r) INTO v_current;
      END IF;
      IF v_current IS DISTINCT FROM v_expected
        AND public.usage_repair_evidence_utc(v_current)
          IS DISTINCT FROM public.usage_repair_evidence_utc(v_expected) THEN
        RAISE EXCEPTION 'Rollback conflict in % at ledger entry %', v_entry.table_name, v_entry.id
          USING ERRCODE = '55000';
      END IF;
    END IF;
    IF v_entry.table_name = 'usage_agent_daily' THEN
      INSERT INTO public.usage_agent_daily
      SELECT (pg_catalog.jsonb_populate_record(NULL::public.usage_agent_daily, v_entry.before_row)).*;
    ELSE
      INSERT INTO public.device_usage
      SELECT (pg_catalog.jsonb_populate_record(NULL::public.device_usage, v_entry.before_row)).*;
    END IF;
    v_restored := v_restored + 1;
  END LOOP;

  FOR v_entry IN
    SELECT * FROM public.usage_corrections_ledger
    WHERE batch_id = p_batch_id
      AND table_name NOT IN ('usage_agent_daily', 'device_usage', 'usage_device_reconciliation_decisions')
    ORDER BY id DESC
  LOOP
    IF v_entry.table_name = 'usage_device_reconciliation_candidates' THEN
      INSERT INTO public.usage_device_reconciliation_candidates
      SELECT (pg_catalog.jsonb_populate_record(
        NULL::public.usage_device_reconciliation_candidates, v_entry.before_row
      )).*
      ON CONFLICT (id) DO UPDATE
      SET user_id = EXCLUDED.user_id,
          device_id_a = EXCLUDED.device_id_a,
          device_id_b = EXCLUDED.device_id_b,
          normalized_hostname = EXCLUDED.normalized_hostname,
          overlap_dates = EXCLUDED.overlap_dates,
          divergent_dates = EXCLUDED.divergent_dates,
          status = EXCLUDED.status,
          proof = EXCLUDED.proof,
          created_at = EXCLUDED.created_at,
          resolved_at = EXCLUDED.resolved_at;
      v_restored := v_restored + 1;
    ELSIF v_entry.table_name = 'posts' THEN
      INSERT INTO public.posts
      SELECT (pg_catalog.jsonb_populate_record(
        NULL::public.posts, v_entry.before_row
      )).*
      ON CONFLICT (id) DO UPDATE
      SET user_id = EXCLUDED.user_id,
          daily_usage_id = EXCLUDED.daily_usage_id,
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          images = EXCLUDED.images,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          usage_generated_title = EXCLUDED.usage_generated_title;
      v_restored := v_restored + 1;
    ELSIF v_entry.table_name = 'usage_installation_aliases' THEN
      INSERT INTO public.usage_installation_aliases
      SELECT (pg_catalog.jsonb_populate_record(
        NULL::public.usage_installation_aliases, v_entry.before_row
      )).*
      ON CONFLICT (user_id, device_id) DO UPDATE
      SET canonical_device_id = EXCLUDED.canonical_device_id,
          name = EXCLUDED.name,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at;
      v_restored := v_restored + 1;
    ELSIF v_entry.table_name = 'daily_usage' THEN
      INSERT INTO public.daily_usage
      SELECT (pg_catalog.jsonb_populate_record(
        NULL::public.daily_usage, v_entry.before_row
      )).*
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
          is_verified = EXCLUDED.is_verified,
          raw_hash = EXCLUDED.raw_hash,
          collector_meta = EXCLUDED.collector_meta,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at;
      v_restored := v_restored + 1;
    END IF;
  END LOOP;

  FOR v_entry IN
    SELECT DISTINCT user_id
    FROM public.usage_corrections_ledger
    WHERE batch_id = p_batch_id
  LOOP
    PERFORM public.recalculate_user_level(v_entry.user_id);
  END LOOP;

  UPDATE public.usage_repair_batches
  SET status = 'rolled_back', updated_at = now()
  WHERE id = p_batch_id;
  RETURN jsonb_build_object('batch_id', p_batch_id, 'restored_rows', v_restored);
END;
$function$;
