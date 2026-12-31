const MODEL_COLOR_FALLBACK_PALETTE = [
  "#EF4444",
  "#F59E0B",
  "#10B981",
  "#06B6D4",
  "#8B5CF6",
  "#EC4899",
] as const;

const MODEL_COLOR_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/Claude Fable/, "#C2410C"],
  [/Claude Opus/, "#DF561F"],
  [/Claude Sonnet/, "#F08A5D"],
  [/Claude Haiku/, "#F7B267"],
  [/GPT-5/, "#2A9D8F"],
  [/GPT-4o/, "#4C78A8"],
  [/^o3/i, "#3B82F6"],
  [/^o4/i, "#6366F1"],
] as const;

export function modelColor(name: string): string {
  for (const [pattern, color] of MODEL_COLOR_PATTERNS) {
    if (pattern.test(name)) return color;
  }

  const index = hashString(name) % MODEL_COLOR_FALLBACK_PALETTE.length;
  return MODEL_COLOR_FALLBACK_PALETTE[index]!;
}

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}
