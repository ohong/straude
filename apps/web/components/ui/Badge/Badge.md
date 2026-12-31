# Badge

A badge labels a value. The caller knows whether the value is a rank, an adoption level or a verification state. Include a readable number or word so color is never the only distinction.

```tsx
import { Badge } from "@/components/ui/Badge";

export function LevelLabel({ level }: { level: number }) {
  return (
    <Badge variant="level" title={`L${level} · 30-day heat check`}>L{level}</Badge>
  );
}
```

Use the leaderboard's existing rank mapping. Do not infer eligibility from a dollar value or apply a medal gradient to an adoption level. When the level opens an explanation, use [LevelBadge](../../app/shared/LevelBadge.tsx). Inside a linked row use the passive badge to avoid nesting interactive elements.

[Source](index.tsx) · [Desktop and mobile rows](../../app/leaderboard/LeaderboardTable.tsx)
