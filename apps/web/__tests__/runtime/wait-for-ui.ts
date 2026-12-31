import { vi } from "vitest";

export function waitForUI(assertion: () => void) {
  return vi.waitFor(assertion, { interval: 10 });
}
