-- The original trigger runs the same combined users/profiles function.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_trigger
    WHERE tgrelid = 'auth.users'::regclass AND tgname = 'on_auth_user_created'
      AND tgfoid = 'public.handle_new_user()'::regprocedure AND tgenabled IN ('O', 'A')
  ) THEN
    DROP TRIGGER IF EXISTS on_auth_user_created_bao ON auth.users;
  END IF;
END;
$$;
