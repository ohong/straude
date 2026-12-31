# Textarea

Use the regular field for prose. Reserve `variant="code"` for structured input such as the JSON payload on the import page.

```tsx
"use client";

import { useState } from "react";
import { Textarea } from "@/components/ui/Textarea";

export function ImportField() {
  const [json, setJson] = useState("");
  return (
    <>
      <label htmlFor="usage-json">Usage JSON</label>
      <Textarea id="usage-json" name="usage" variant="code" rows={12}
        value={json} onChange={event => setJson(event.target.value)} />
    </>
  );
}
```

Leave Enter available for newlines. If a shortcut submits the form, keep a visible submit action and run the same validation. Let the caller retain the draft on failure. Use `min-h-0` only where the number of rows has to determine the compact composer height. For field errors, follow the [Input example](../Input/Input.md).

[Source](index.tsx) · [Field styling and ARIA](../field.ts) · [Usage import](../../../app/%28app%29/settings/import/page.tsx) · [Message composer](../../app/messages/MessagesInbox.tsx)
