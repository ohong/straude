export const theme = {
  accent: '#DF561F',
  muted: 'gray',
  dim: 'blackBright',
  text: undefined,
  bright: 'white',
  positive: 'green',
  negative: 'red',
} as const;

type Theme = typeof theme;

export const modelColors: Record<string, string> = {
  'Claude Fable':  '#C2410C',
  'Claude Opus':   '#DF561F',
  'Claude Sonnet': '#F08A5D',
  'Claude Haiku':  '#F7B267',
  'GPT-5':         '#8B5CF6',
  'GPT-4o':        '#A78BFA',
  'o3':            '#7C3AED',
  'o4':            '#6D28D9',
};

export const modelFallback = ['#EF4444', '#F59E0B', '#10B981', '#06B6D4', '#8B5CF6', '#EC4899'];
