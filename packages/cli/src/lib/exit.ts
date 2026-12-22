import { AuthRequiredError } from "./auth.js";
import { ApiHttpError, ApiTimeoutError, isRetryableNetworkError } from "./api.js";
import { CollectorTimeoutError, PricingUnavailableError } from "./ccusage.js";

export const CLI_EXIT = {
  OK: 0,
  PERMANENT: 1,
  AUTH_REQUIRED: 2,
  TEMPORARY: 75,
} as const;

export class SyncBusyError extends Error {}

export function classifyError(error: unknown): number {
  if (error instanceof Error && error.name === "LoginCommandError" && error.cause) return classifyError(error.cause);
  if (error instanceof AuthRequiredError) return CLI_EXIT.AUTH_REQUIRED;
  if (error instanceof ApiHttpError) {
    if (error.status === 401) return CLI_EXIT.AUTH_REQUIRED;
    return error.retryable ? CLI_EXIT.TEMPORARY : CLI_EXIT.PERMANENT;
  }
  if (error instanceof SyncBusyError || error instanceof ApiTimeoutError || error instanceof CollectorTimeoutError
    || error instanceof PricingUnavailableError || isRetryableNetworkError(error)) {
    return CLI_EXIT.TEMPORARY;
  }
  return CLI_EXIT.PERMANENT;
}
