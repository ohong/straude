const MENTION_RE = /(?:^|(?<=[^a-zA-Z0-9_-]))@([a-zA-Z0-9_-]{1,39})\b/g;

export function parseMentions(text: string): string[] {
  const matches = text.matchAll(MENTION_RE);
  const usernames = new Set<string>();
  for (const m of matches) {
    usernames.add(m[1]);
  }
  return Array.from(usernames);
}

export function getMentionQuery(
  text: string,
  cursorPos: number,
): string | null {
  const before = text.slice(0, cursorPos);
  const match = before.match(/(?:^|[^a-zA-Z0-9_-])@([a-zA-Z0-9_-]{0,39})$/);
  if (!match) return null;
  return match[1].toLowerCase();
}

export function mentionsToMarkdownLinks(text: string): string {
  return text.replace(MENTION_RE, (full, username: string) => {
    return `[@${username}](/u/${username})`;
  });
}
