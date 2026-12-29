-- Idempotency & concurrency guards across write paths.
-- Safe for existing production data:
--   - All new columns are nullable (no table rewrites or failing constraints).
--   - All new unique indexes are partial (WHERE idempotency_key IS NOT NULL),
--     so existing rows with NULL idempotency_key cannot conflict.
--   - Post-mention deduplication uses an advisory transaction lock rather than
--     adding a unique constraint over historical notifications rows that could
--     already contain duplicates.
--
-- Reversible rollback SQL:
--   DROP FUNCTION IF EXISTS public.claim_post_mention_notifications(uuid, uuid, uuid[]);
--   DROP INDEX IF EXISTS public.comments_user_idempotency_key_idx;
--   DROP INDEX IF EXISTS public.direct_messages_sender_idempotency_key_idx;
--   DROP INDEX IF EXISTS public.company_suggestions_user_idempotency_key_idx;
--   DROP INDEX IF EXISTS public.workspaces_creator_idempotency_key_idx;
--   ALTER TABLE public.comments DROP COLUMN IF EXISTS idempotency_key;
--   ALTER TABLE public.direct_messages DROP COLUMN IF EXISTS idempotency_key;
--   ALTER TABLE public.company_suggestions DROP COLUMN IF EXISTS idempotency_key;
--   ALTER TABLE public.workspaces DROP COLUMN IF EXISTS idempotency_key;
--   ALTER TABLE public.users DROP COLUMN IF EXISTS inactive_nudge_sent_at;
--   -- And re-apply workspace_action from 20261221090400_deleted_workspace_members.sql.

-- 1. Cron nudge-inactive: durable claim timestamp to prevent concurrent/hourly double emails.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS inactive_nudge_sent_at TIMESTAMPTZ;

-- 2. Durable idempotency keys for create-resource endpoints.
ALTER TABLE public.comments
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS comments_user_idempotency_key_idx
  ON public.comments (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.direct_messages
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS direct_messages_sender_idempotency_key_idx
  ON public.direct_messages (sender_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.company_suggestions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS company_suggestions_user_idempotency_key_idx
  ON public.company_suggestions (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_creator_idempotency_key_idx
  ON public.workspaces (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 3. Atomic post-mention notification claim (prevents duplicate notifications & emails
--    when two PATCH /api/posts/[id] requests race on the same post).
CREATE OR REPLACE FUNCTION public.claim_post_mention_notifications(
  p_post_id uuid,
  p_actor_id uuid,
  p_recipient_ids uuid[]
)
RETURNS SETOF uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('post-mention-notif:' || p_post_id::text, 0)
  );

  RETURN QUERY
  WITH candidates AS (
    SELECT DISTINCT unnest(p_recipient_ids) AS recipient_id
  ),
  missing AS (
    SELECT c.recipient_id
    FROM candidates c
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.type = 'mention'
        AND n.comment_id IS NULL
        AND n.post_id = p_post_id
        AND n.user_id = c.recipient_id
    )
  ),
  inserted AS (
    INSERT INTO public.notifications (user_id, actor_id, type, post_id)
    SELECT m.recipient_id, p_actor_id, 'mention', p_post_id
    FROM missing m
    RETURNING user_id
  )
  SELECT user_id FROM inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_post_mention_notifications(uuid, uuid, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_post_mention_notifications(uuid, uuid, uuid[])
  TO service_role;

-- 4. Workspace idempotency:
--    - create: deduplicates by (created_by, idempotency_key) when provided.
--    - invite: updates any existing active pending invite for (workspace_id, email)
--      instead of inserting duplicate pending rows.
--    - join: returns { workspace_id } idempotently if the same active member retries
--      with the same accepted invite.
CREATE OR REPLACE FUNCTION public.workspace_action(p_actor uuid, p_action text, p_workspace uuid DEFAULT NULL, p_input jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  w public.workspaces%ROWTYPE;
  m public.workspace_members%ROWTYPE;
  i public.workspace_invites%ROWTYPE;
  s public.workspace_sources%ROWTYPE;
  d jsonb;
  result jsonb;
  day date;
  identities uuid[];
  identity uuid;
  idem_key text;
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  -- Finish joins and source connections before account deletion takes its profile lock.
  PERFORM FROM public.users WHERE id=p_actor AND deleted_at IS NULL FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_action = 'list' THEN
    RETURN jsonb_build_object('workspaces', COALESCE((
      SELECT jsonb_agg(to_jsonb(ws) || jsonb_build_object('role', mem.role) ORDER BY ws.created_at)
      FROM public.workspaces ws JOIN public.workspace_members mem ON mem.workspace_id = ws.id
      WHERE mem.user_id = p_actor AND mem.removed_at IS NULL
    ), '[]'::jsonb));
  END IF;
  IF p_action = 'create' THEN
    idem_key := NULLIF(btrim(COALESCE(p_input->>'idempotency_key', '')), '');
    IF idem_key IS NOT NULL THEN
      INSERT INTO public.workspaces(name, created_by, idempotency_key)
      VALUES (p_input->>'name', p_actor, idem_key)
      ON CONFLICT (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
      RETURNING * INTO w;
      IF w.id IS NULL THEN
        SELECT * INTO w FROM public.workspaces
        WHERE created_by = p_actor AND idempotency_key = idem_key;
      END IF;
    ELSE
      INSERT INTO public.workspaces(name, created_by) VALUES (p_input->>'name', p_actor) RETURNING * INTO w;
    END IF;
    INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES (w.id,p_actor,'owner')
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
    RETURN jsonb_build_object('workspace',to_jsonb(w));
  END IF;
  IF p_action = 'join' THEN
    SELECT * INTO i FROM public.workspace_invites WHERE token_hash = p_input->>'token_hash';
    IF NOT FOUND THEN RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE = '42501'; END IF;
    p_workspace := i.workspace_id;
  END IF;
  SELECT * INTO w FROM public.workspaces WHERE id = p_workspace FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workspace unavailable' USING ERRCODE = '42501'; END IF;
  IF p_action = 'join' THEN
    SELECT * INTO i FROM public.workspace_invites WHERE id = i.id FOR UPDATE;
    IF i.revoked_at IS NOT NULL OR i.expires_at <= now()
      OR i.email IS DISTINCT FROM lower(p_input->>'actor_email')
      OR EXISTS (SELECT 1 FROM public.workspace_members former
        WHERE former.workspace_id=w.id AND former.user_id=p_actor
          AND former.removed_at IS NOT NULL AND i.created_at<=former.removed_at) THEN
      RAISE EXCEPTION 'Invitation unavailable for this account' USING ERRCODE = '42501';
    END IF;
    IF i.accepted_at IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.workspace_members active
        WHERE active.workspace_id = w.id AND active.user_id = p_actor AND active.removed_at IS NULL
      ) THEN
        RETURN jsonb_build_object('workspace_id', w.id);
      END IF;
      RAISE EXCEPTION 'Invitation unavailable for this account' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.workspace_members(workspace_id,user_id,role,email) VALUES (w.id,p_actor,'member',lower(p_input->>'actor_email'))
    ON CONFLICT (workspace_id,user_id) DO UPDATE SET removed_at = NULL, email = EXCLUDED.email,
      joined_at = CASE WHEN public.workspace_members.removed_at IS NULL THEN public.workspace_members.joined_at ELSE now() END;
    UPDATE public.workspace_invites SET accepted_at = now() WHERE id = i.id;
    RETURN jsonb_build_object('workspace_id',w.id);
  END IF;
  SELECT * INTO m FROM public.workspace_members
    WHERE workspace_id = w.id AND user_id = p_actor AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workspace unavailable' USING ERRCODE = '42501'; END IF;
  IF p_action IN ('detail','report') THEN
    result := jsonb_build_object('workspace',to_jsonb(w),'role',m.role,
      'members',COALESCE((SELECT jsonb_agg(to_jsonb(mem) || jsonb_build_object('display_name',COALESCE(u.display_name,u.username),'email',mem.email) ORDER BY mem.joined_at)
        FROM public.workspace_members mem JOIN public.users u ON u.id=mem.user_id WHERE mem.workspace_id=w.id),'[]'::jsonb),
      'sources',COALESCE((SELECT jsonb_agg(to_jsonb(src) || jsonb_build_object(
        'latest_usage_date',(SELECT max(usage.date) FROM public.workspace_usage_days usage WHERE usage.source_id=src.id)
      ) ORDER BY src.created_at) FROM public.workspace_sources src WHERE src.workspace_id=w.id),'[]'::jsonb));
    IF p_action = 'detail' THEN
      RETURN result || jsonb_build_object('invites',CASE WHEN m.role='owner' THEN COALESCE((
        SELECT jsonb_agg(to_jsonb(inv)-'token_hash' ORDER BY inv.created_at) FROM public.workspace_invites inv WHERE inv.workspace_id=w.id
      ),'[]'::jsonb) ELSE '[]'::jsonb END);
    END IF;
    IF (p_input->>'end')::date < (p_input->>'start')::date
      OR (p_input->>'end')::date - (p_input->>'start')::date > 366 THEN
      RAISE EXCEPTION 'Invalid report range' USING ERRCODE='22023';
    END IF;
    RETURN result || jsonb_build_object('days',COALESCE((
      SELECT jsonb_agg(to_jsonb(usage) ORDER BY usage.date,usage.source_id) FROM public.workspace_usage_days usage
      WHERE usage.workspace_id=w.id AND usage.date BETWEEN (p_input->>'start')::date AND (p_input->>'end')::date
    ),'[]'::jsonb));
  END IF;
  IF p_action = 'source' THEN
    IF p_input->'work_only' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'A work-only source must be explicitly confirmed' USING ERRCODE='22023';
    END IF;
    SELECT array_agg(DISTINCT candidate) INTO identities FROM (
      SELECT unnest(ARRAY[(p_input->>'installation_id')::uuid,(p_input->>'previous_device_id')::uuid]) AS candidate
      UNION SELECT alias.canonical_device_id FROM public.usage_installation_aliases alias
        WHERE alias.user_id=p_actor AND alias.device_id=ANY(ARRAY[(p_input->>'installation_id')::uuid,(p_input->>'previous_device_id')::uuid])
    ) candidates WHERE candidate IS NOT NULL;
    FOR identity IN SELECT unnest(identities) ORDER BY 1 LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor::text || ':work-source:' || identity::text,0));
    END LOOP;
    SELECT * INTO s FROM public.workspace_sources
      WHERE user_id=p_actor AND installation_id=(p_input->>'installation_id')::uuid AND revoked_at IS NULL;
    IF EXISTS (SELECT 1 FROM public.workspace_sources src
      WHERE src.user_id=p_actor AND src.revoked_at IS NULL AND src.id IS DISTINCT FROM s.id AND (
        src.installation_id=ANY(identities) OR src.previous_device_id=ANY(identities)
        OR EXISTS (SELECT 1 FROM public.usage_installation_aliases alias
          WHERE alias.user_id=p_actor AND alias.device_id=ANY(ARRAY[src.installation_id,src.previous_device_id])
            AND alias.canonical_device_id=ANY(identities))
      )) THEN
      RAISE EXCEPTION 'This device identity already belongs to an active work source' USING ERRCODE='22023';
    END IF;
    IF s.id IS NOT NULL THEN
      IF s.workspace_id<>w.id THEN RAISE EXCEPTION 'Source belongs to another workspace' USING ERRCODE='22023'; END IF;
      IF s.previous_device_id IS NOT NULL AND p_input->>'previous_device_id' IS NOT NULL
        AND s.previous_device_id<>(p_input->>'previous_device_id')::uuid THEN
        RAISE EXCEPTION 'The previous device identity cannot be changed' USING ERRCODE='22023';
      END IF;
      UPDATE public.workspace_sources SET previous_device_id=COALESCE(previous_device_id,(p_input->>'previous_device_id')::uuid)
        WHERE id=s.id RETURNING * INTO s;
      RETURN jsonb_build_object('source',to_jsonb(s));
    END IF;
    INSERT INTO public.workspace_sources(workspace_id,user_id,installation_id,previous_device_id,name)
      VALUES(w.id,p_actor,(p_input->>'installation_id')::uuid,(p_input->>'previous_device_id')::uuid,p_input->>'name') RETURNING * INTO s;
    RETURN jsonb_build_object('source',to_jsonb(s));
  END IF;
  IF p_action = 'sync' THEN
    SELECT * INTO s FROM public.workspace_sources WHERE id=(p_input->>'source_id')::uuid
      AND workspace_id=w.id AND user_id=p_actor AND installation_id=(p_input->>'installation_id')::uuid AND revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Work source unavailable; enroll a work-only source' USING ERRCODE='42501'; END IF;
    IF p_input->>'timezone' IS DISTINCT FROM 'UTC' OR jsonb_typeof(p_input->'entries') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_input->'entries') NOT BETWEEN 1 AND 31 THEN
      RAISE EXCEPTION 'Invalid private sync' USING ERRCODE='22023';
    END IF;
    FOR d IN SELECT value FROM jsonb_array_elements(p_input->'entries') LOOP
      day := (d->>'date')::date;
      IF day IS NULL OR day < s.start_date OR day > today OR day < today-30 THEN
        RAISE EXCEPTION 'Date outside this source sharing window' USING ERRCODE='22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.workspace_usage_days previous,
          LATERAL jsonb_array_elements(previous.agents) old_agent
        WHERE previous.source_id=s.id AND previous.date=day AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(d->'agents') new_agent
          WHERE new_agent->>'agent'=old_agent->>'agent'
            AND (new_agent->>'input_tokens')::numeric >= (old_agent->>'input_tokens')::numeric
            AND (new_agent->>'output_tokens')::numeric >= (old_agent->>'output_tokens')::numeric
            AND (new_agent->>'reasoning_output_tokens')::numeric >= (old_agent->>'reasoning_output_tokens')::numeric
            AND (new_agent->>'cache_creation_tokens')::numeric >= (old_agent->>'cache_creation_tokens')::numeric
            AND (new_agent->>'cache_read_tokens')::numeric >= (old_agent->>'cache_read_tokens')::numeric
            AND (new_agent->>'total_tokens')::numeric >= (old_agent->>'total_tokens')::numeric
        )
      ) THEN
        RAISE EXCEPTION 'Previously received usage decreased. Restore this work source logs and retry; automatic corrections are not supported.' USING ERRCODE='22023';
      END IF;
      INSERT INTO public.workspace_usage_days(source_id,workspace_id,user_id,date,agents)
        VALUES(s.id,w.id,p_actor,day,d->'agents')
        ON CONFLICT(source_id,date) DO UPDATE SET agents=EXCLUDED.agents,received_at=now();
    END LOOP;
    UPDATE public.workspace_sources SET first_sync_at=COALESCE(first_sync_at,now()),last_received_at=now()
      WHERE id=s.id RETURNING * INTO s;
    RETURN jsonb_build_object('accepted_days',jsonb_array_length(p_input->'entries'),'first_sync_at',s.first_sync_at,'last_received_at',s.last_received_at);
  END IF;
  IF m.role <> 'owner' THEN RAISE EXCEPTION 'Workspace owner required' USING ERRCODE='42501'; END IF;
  IF p_action = 'invite' THEN
    SELECT * INTO i FROM public.workspace_invites
      WHERE workspace_id = w.id
        AND email = lower(p_input->>'email')
        AND revoked_at IS NULL
        AND accepted_at IS NULL
        AND expires_at > now()
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    IF FOUND THEN
      UPDATE public.workspace_invites
        SET token_hash = p_input->>'token_hash',
            expires_at = now() + interval '7 days'
        WHERE id = i.id
        RETURNING * INTO i;
      RETURN jsonb_build_object('invite', to_jsonb(i) - 'token_hash');
    END IF;
    INSERT INTO public.workspace_invites(workspace_id,email,token_hash)
      VALUES(w.id,lower(p_input->>'email'),p_input->>'token_hash') RETURNING * INTO i;
    RETURN jsonb_build_object('invite',to_jsonb(i)-'token_hash');
  ELSIF p_action = 'revoke' THEN
    UPDATE public.workspace_invites SET revoked_at=now() WHERE id=(p_input->>'invite_id')::uuid AND workspace_id=w.id;
    RETURN jsonb_build_object('ok',true);
  ELSIF p_action = 'remove' THEN
    IF p_input->>'user_id'=p_actor::text THEN RAISE EXCEPTION 'The owner cannot remove themselves' USING ERRCODE='22023'; END IF;
    UPDATE public.workspace_members SET removed_at=now() WHERE workspace_id=w.id AND user_id=(p_input->>'user_id')::uuid AND role='member';
    UPDATE public.workspace_invites SET revoked_at=now() WHERE workspace_id=w.id AND accepted_at IS NULL AND email=(SELECT email FROM public.workspace_members WHERE workspace_id=w.id AND user_id=(p_input->>'user_id')::uuid);
    UPDATE public.workspace_sources SET revoked_at=now() WHERE workspace_id=w.id AND user_id=(p_input->>'user_id')::uuid AND revoked_at IS NULL;
    RETURN jsonb_build_object('ok',true);
  END IF;
  RAISE EXCEPTION 'Unknown workspace action' USING ERRCODE='22023';
END;
$$;
