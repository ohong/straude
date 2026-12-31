import { addCalendarDays, listCalendarDates } from '../lib/calendar.js';
import React from 'react';
import { Box, Text } from 'ink';
import { formatTokens } from '@straude/shared/format';
import { theme } from './theme.js';
import { BarChart } from './BarChart.js';
import { ModelPalette } from './ModelPalette.js';
import { LeaderboardSnippet } from './LeaderboardSnippet.js';

export interface DashboardData {
  username: string | null;
  level: number | null;
  streak: number;
  window_end?: string;
  daily: Array<{ date: string; cost_usd: number }>;
  week_cost: number;
  prev_week_cost: number;
  leaderboard: {
    rank: number;
    total_users: number;
    cost?: number;
    above: Array<{ username: string | null; cost: number; rank: number }>;
    below: Array<{ username: string | null; cost: number; rank: number }>;
  } | null;
  model_breakdown?: Array<{
    model: string;
    cost_usd: number;
  }>;
  total_output_tokens?: number;
}

export interface PushSummaryProps {
  dashboard: DashboardData;
  postUrl?: string;
  detectedSources?: string[];
}

export function PushSummary({ dashboard, postUrl, detectedSources }: PushSummaryProps) {
  const username = dashboard.username?.trim();
  // Last 7 days for bar chart
  const today = dashboard.window_end ?? new Date().toISOString().slice(0, 10);
  const costs = new Map(dashboard.daily.map(row => [row.date, row.cost_usd]));
  const last7 = listCalendarDates(addCalendarDays(today, -6), today)
    .map(date => ({ date, cost_usd: costs.get(date) ?? 0 }));

  // Percentile from leaderboard
  const percentile = dashboard.leaderboard && dashboard.leaderboard.total_users > 0
    ? Math.max(1, Math.round((dashboard.leaderboard.rank / dashboard.leaderboard.total_users) * 100))
    : null;

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <Box>
        <Text color={theme.accent} bold>straude</Text>
        <Text color={theme.muted}> · </Text>
        <Text color={theme.bright} bold>{username ? `@${username}` : 'Your account'}</Text>
        {dashboard.level != null && (
          <Text color={theme.muted}> · Lv {dashboard.level}</Text>
        )}
        {dashboard.streak > 0 && (
          <>
            <Text color={theme.muted}> · </Text>
            <Text>🔥 </Text>
            <Text color={theme.accent} bold>{dashboard.streak}d</Text>
          </>
        )}
        {dashboard.total_output_tokens != null && dashboard.total_output_tokens > 0 && (
          <>
            <Text color={theme.muted}> · </Text>
            <Text color={theme.text}>{formatTokens(dashboard.total_output_tokens)} lifetime output tokens</Text>
          </>
        )}
      </Box>

      {/* Bar chart with percentile context */}
      <Box marginTop={1}>
        <BarChart
          data={last7}
          weekTotal={dashboard.week_cost}
          prevWeekTotal={dashboard.prev_week_cost}
          percentile={percentile}
        />
      </Box>

      {/* Model palette */}
      {dashboard.model_breakdown && dashboard.model_breakdown.length > 0 && (
        <Box marginTop={1}>
          <ModelPalette breakdown={dashboard.model_breakdown} />
        </Box>
      )}

      {/* Leaderboard (compact: 1 above, you, 1 below) */}
      {dashboard.leaderboard && (
        <Box marginTop={1}>
          <LeaderboardSnippet
            leaderboard={dashboard.leaderboard}
            username={dashboard.username}
            userCost={dashboard.leaderboard.cost ?? dashboard.week_cost}
          />
        </Box>
      )}

      {/* Detected local sources */}
      {detectedSources !== undefined && (
        <Box marginTop={1}>
          <Text color={theme.muted}>{'SOURCES  '}</Text>
          <Text color={detectedSources.length > 0 ? theme.text : theme.muted}>
            {detectedSources.length > 0 ? detectedSources.join(' · ') : 'none detected'}
          </Text>
        </Box>
      )}

      {/* Compact footer: link to latest post */}
      {postUrl && (
        <Box marginTop={1}>
          <Text color={theme.positive}>✓ </Text>
          <Text color={theme.muted}>{postUrl}</Text>
        </Box>
      )}
    </Box>
  );
}
