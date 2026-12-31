# Button

Use a button for an action in the current view. Use `buttonStyles` on a real link when the prominent action navigates. This preserves link behavior such as opening Usage in another tab.

```tsx
import Link from "next/link";
import { Button, buttonStyles } from "@/components/ui/Button";

export function SaveChanges({ saving }: { saving: boolean }) {
  return (
    <Button type="submit" size="tall" disabled={saving} className="w-full">
      {saving ? "Saving…" : "Save changes"}
    </Button>
  );
}

export function UsageLink() {
  return (
    <Link href="/usage" className={buttonStyles({ size: "tall", className: "w-full" })}>
      View my usage
    </Link>
  );
}
```

Inside a form give non-submit actions `type="button"`. Use `secondary` for an alternative, `ghost` for a low-emphasis action and `landing-secondary` against the fixed dark consent surface. Use `tall` when the form calls for the taller action with the regular text size. Keep the pending guard and the outcome in the caller. A disabled button alone cannot explain a failed save.

[Source and style helper](index.tsx) · [Onboarding](../../../app/%28onboarding%29/onboarding/page.tsx) · [Consent choices](../../landing/CookieConsentModal.tsx)
