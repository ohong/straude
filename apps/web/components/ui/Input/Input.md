# Input

Use one field for one value. Keep the visible label when the value replaces the placeholder. Use the native input type and autocomplete hint so the keyboard and browser can help.

```tsx
import { Input } from "@/components/ui/Input";

export function EmailField({ error }: { error?: string }) {
  return (
    <>
      <label htmlFor="email">Email</label>
      <Input id="email" name="email" type="email" autoComplete="email"
        required error={Boolean(error)} errorId="email-error" />
      {error && <p id="email-error" role="alert" className="text-error">{error}</p>}
    </>
  );
}
```

The caller renders the message. `errorId` links it while `error` is true. If help text must also be read, pass the full space-separated list of active IDs in `aria-describedby`. Explicit native props take precedence. Use `variant="compact"` for the denser fields in the company suggestion dialog. Forward the initial-focus ref to the field itself.

[Source](index.tsx) · [Field styling and ARIA](../field.ts) · [Login](../../../app/%28auth%29/login/page.tsx) · [Company dialog](../../app/token-rich/SuggestCompanyWidget.tsx)
