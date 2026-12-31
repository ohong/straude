ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS team_url text,
  ADD COLUMN IF NOT EXISTS team_favicon_url text;

GRANT SELECT (team_url, team_favicon_url) ON public.users TO anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'team-favicons',
  'team-favicons',
  true,
  524288,
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/svg+xml',
    'image/x-icon',
    'image/vnd.microsoft.icon',
    'image/webp'
  ]
) ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Anyone can view team favicons" ON storage.objects;
CREATE POLICY "Anyone can view team favicons"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'team-favicons');
