-- Deploy the web release that reads prompts through the service client first.
DROP POLICY IF EXISTS "Authenticated users can view visible prompt submissions"
  ON public.prompt_submissions;

-- PostgreSQL also revokes the corresponding grants on every column.
REVOKE SELECT ON public.prompt_submissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.prompt_submissions TO service_role;
