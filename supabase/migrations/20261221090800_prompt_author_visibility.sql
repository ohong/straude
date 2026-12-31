DROP POLICY IF EXISTS "Authenticated users can view visible prompt submissions"
  ON public.prompt_submissions;

REVOKE SELECT ON public.prompt_submissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.prompt_submissions TO service_role;
