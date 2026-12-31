UPDATE public.users
SET is_public = false
WHERE id IN (
  SELECT id FROM auth.users WHERE email LIKE '%@example.com'
);
