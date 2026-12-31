# Decision — Open Usage after confirmed setup

| Field | Record |
| --- | --- |
| Status | Accepted for the shipped onboarding flow in [PR #244](https://github.com/ohong/straude/pull/244). |
| Scope | The first successful personal sync, including a private profile with no linked post. |
| Decision | Keep the copyable command and diagnostics while waiting. Offer “View my usage” after setup succeeds and the survey step ends. Make the post link conditional. |
| Rationale | A receipt gives the builder something useful to inspect even when the social post has no URL. |
| Evidence | [Shipped change](https://github.com/ohong/straude/commit/031872ad1743c2e08ae945d60a9413c0723de594), [onboarding](../../../../apps/web/app/%28onboarding%29/onboarding/page.tsx), [usage status](../../../../apps/web/app/api/usage/status/route.ts). |
| Exceptions | An expired sign-in needs a way back. A failed setup update after receipt needs a retry. Exploring the feed can bypass sync. |
| Bad example | Treat copying the command as a successful sync, or hide every destination when the post URL is missing. |
| Good example | With completed setup and no linked post, show “View my usage” and the profile or feed alternative. Preserve the selected audience. |
| Assumptions | Usage remains a personal destination. Shipping the link gives no evidence of a visit or a change in activation. |
| Open decisions | The [existing measurement question](../../OPEN_QUESTIONS.md#phase-3) covers the evidence needed to claim a view. |

Repeat [the handoff check](../references/rules.md#ruleconfirm-before-handoff). Avoid asking the builder to push the same data again when only the profile update failed.
