ALTER TABLE public.users ADD COLUMN deleted_at timestamptz;

UPDATE public.users AS u
SET deleted_at = now(), team_url = NULL, team_favicon_url = NULL
FROM auth.users AS a
WHERE a.id = u.id
  AND u.username = 'deleted_' || left(u.id::text, 8)
  AND a.banned_until > now();
