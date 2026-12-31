CREATE OR REPLACE FUNCTION public.lookup_user_id_by_email(p_email text)
  RETURNS uuid
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
DECLARE
  found_id uuid;
BEGIN
  SELECT id INTO found_id
  FROM auth.users
  WHERE email = lower(p_email)
  LIMIT 1;
  RETURN found_id;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_user_id_by_email(text) FROM anon;
GRANT EXECUTE ON FUNCTION public.lookup_user_id_by_email(text) TO authenticated;;
