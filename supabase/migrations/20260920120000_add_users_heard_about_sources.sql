ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS heard_about_sources TEXT[]
CHECK (
  heard_about_sources IS NULL
  OR cardinality(heard_about_sources) <= 20
);;
