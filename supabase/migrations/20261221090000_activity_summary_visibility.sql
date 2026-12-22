DROP POLICY IF EXISTS "Anyone can view achievements" ON public.user_achievements;
DROP POLICY IF EXISTS "View accessible achievements" ON public.user_achievements;
CREATE POLICY "View accessible achievements" ON public.user_achievements FOR SELECT
USING (
  user_id = (SELECT auth.uid())
  OR EXISTS (SELECT FROM public.users WHERE id = user_achievements.user_id AND is_public)
  OR EXISTS (SELECT FROM public.follows
    WHERE follower_id = (SELECT auth.uid()) AND following_id = user_achievements.user_id)
);

DROP POLICY IF EXISTS "Authenticated users can read all levels" ON public.user_levels;
DROP POLICY IF EXISTS "View accessible levels" ON public.user_levels;
CREATE POLICY "View accessible levels" ON public.user_levels FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR EXISTS (SELECT FROM public.users WHERE id = user_levels.user_id AND is_public)
  OR EXISTS (SELECT FROM public.follows
    WHERE follower_id = (SELECT auth.uid()) AND following_id = user_levels.user_id)
);

REVOKE SELECT ON public.user_levels FROM PUBLIC, anon, authenticated;
GRANT SELECT (user_id, level) ON public.user_levels TO authenticated;

REVOKE SELECT ON public.user_achievements FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, achievement_slug) ON public.user_achievements TO anon, authenticated;
