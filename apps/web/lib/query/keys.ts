export const queryKeys = {
  appCounts: () => ["app", "counts"] as const,
  rightSidebar: () => ["app", "right-sidebar"] as const,
  leaderboard: (params: { period: string; region: string }) =>
    ["leaderboard", params.period, params.region] as const,
  notifications: (params?: {
    limit?: number;
    offset?: number;
    type?: string | null;
  }) => ["notifications", params ?? {}] as const,
  messageThreads: (params?: { limit?: number }) =>
    ["messages", "threads", params ?? {}] as const,
  messageConversation: (username: string | null | undefined) =>
    ["messages", "conversation", username ?? ""] as const,
};
