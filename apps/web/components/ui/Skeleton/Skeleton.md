# Skeleton

Reserve the space the loaded content will occupy. Announce the wait once on the parent and hide the placeholder shapes from assistive technology.

```tsx
import { Skeleton } from "@/components/ui/Skeleton";

export function LoadingProfile() {
  return (
    <section role="status" aria-busy="true">
      <span className="sr-only">Loading profile</span>
      <div aria-hidden="true" className="flex items-center gap-3">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 w-32" />
      </div>
    </section>
  );
}
```

Reuse [RouteLoading](../../app/shared/RouteLoading.tsx) for a standard page. Use `rounded-full` for an avatar slot. Keep real rows visible when fetching the next page. Replace the busy region with content, an empty state or a recoverable error when the read settles.

[Source](index.tsx) · [Feed loading](../../../app/%28app%29/feed/loading.tsx)
