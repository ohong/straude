import { vi } from "vitest";

// Check short React updates more often without shortening the timeout on slower machines.
export function waitForUI(assertion: () => void) {
  return vi.waitFor(assertion, { interval: 10 });
}
