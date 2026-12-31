DROP POLICY "Public profiles are viewable by everyone" ON public.users;

CREATE POLICY "Users are readable by everyone"
  ON public.users
  FOR SELECT
  USING (true);
;
