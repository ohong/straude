# Avatar

Use the same identity for the link, the name and the initials. When a link already names the builder, keep the image alt empty. For a standalone portrait supply the person's name.

```tsx
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";

export function ProfileLink({ username, src }: { username: string; src: string | null }) {
  return (
    <Link href={`/u/${username}`} aria-label={`Profile of @${username}`}>
      <Avatar src={src} fallback={username} alt="" size="sm" />
    </Link>
  );
}
```

Pass the name as `fallback` even when the URL is present. Initials cover a missing URL. A failed network request with a nonempty URL is a separate state. Let Avatar choose the image renderer and dimensions. The outer `ring-2 ring-background` separates overlapping kudos avatars on a card.

[Source](index.tsx) · [Leaderboard](../../app/leaderboard/LeaderboardTable.tsx) · [Kudos stack](../../app/feed/ActivityCard.tsx)
