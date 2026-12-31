export const HEARD_ABOUT_OPTION_KEYS = [
  "google",
  "search_engine",
  "friend_or_coworker",
  "newsletter",
  "hacker_news",
  "reddit",
  "x_twitter",
  "linkedin",
  "youtube",
  "instagram",
  "facebook",
  "github",
  "billboards_outside",
  "podcast",
  "ai_agent",
  "other",
] as const;

export type HeardAboutOptionKey = (typeof HEARD_ABOUT_OPTION_KEYS)[number];

export const HEARD_ABOUT_SURVEY_KEYS = [
  "search_engine",
  "friend_or_coworker",
  "x_twitter",
  "github",
  "hacker_news",
  "reddit",
  "newsletter",
  "podcast",
  "youtube",
  "ai_agent",
  "other",
] as const satisfies readonly HeardAboutOptionKey[];

export type HeardAboutSurveyKey = (typeof HEARD_ABOUT_SURVEY_KEYS)[number];

export const HEARD_ABOUT_LABELS: Record<HeardAboutOptionKey, string> = {
  google: "Google",
  search_engine: "Search engine",
  friend_or_coworker: "Friend or coworker",
  newsletter: "Newsletter",
  hacker_news: "Hacker News",
  reddit: "Reddit",
  x_twitter: "X / Twitter",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  instagram: "Instagram",
  facebook: "Facebook",
  github: "GitHub",
  billboards_outside: "Billboards / Outside",
  podcast: "Podcast",
  ai_agent: "AI assistant",
  other: "Other",
};

const OPTION_KEY_SET: ReadonlySet<string> = new Set(HEARD_ABOUT_OPTION_KEYS);

function isHeardAboutOptionKey(value: unknown): value is HeardAboutOptionKey {
  return typeof value === "string" && OPTION_KEY_SET.has(value);
}

export function normalizeHeardAboutSources(value: unknown): HeardAboutOptionKey[] | null {
  if (!Array.isArray(value)) return null;

  const selected = new Set(value.filter(isHeardAboutOptionKey));
  if (selected.size === 0) return null;

  return HEARD_ABOUT_OPTION_KEYS.filter((key) => selected.has(key));
}
