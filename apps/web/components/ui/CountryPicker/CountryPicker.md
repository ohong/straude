# CountryPicker

Use this controlled field for a profile country. Store the code from [the country list](../../../lib/constants/regions.ts). Use an empty string for no selection. A flag or translated name is display text.

```tsx
"use client";

import { useState } from "react";
import { CountryPicker } from "@/components/ui/CountryPicker";

export function CountryField({ initialCode }: { initialCode: string | null }) {
  const [country, setCountry] = useState(initialCode ?? "");
  return (
    <>
      <label htmlFor="settings-country">Country</label>
      <CountryPicker id="settings-country" name="country"
        value={country} onChange={setCountry} />
    </>
  );
}
```

Pass `name` to include the selected code in native form data. The picker supplies the hidden input. The caller decides when to save. Opening moves focus to search. Arrow keys move the highlight, Enter selects and Escape cancels. Selecting, cancelling and clearing return focus to the trigger. Keep option IDs in sync with the search field's active descendant when filtering.

[Source, focus and scrolling](index.tsx) · [List and options](CountryList.tsx) · [Settings](../../app/settings/SettingsClient.tsx)
