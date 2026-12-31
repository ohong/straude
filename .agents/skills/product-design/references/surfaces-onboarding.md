# First sync

Load for first-run commands, progress, recovery, survey or completion. The [onboarding page](../../../../apps/web/app/%28onboarding%29/onboarding/page.tsx) owns the phases. Check the [usage status read](../../../../apps/web/app/api/usage/status/route.ts) and the profile update before editing the handoff.

| Observation | What the builder should see |
| --- | --- |
| No receipt yet | A copyable command, the terminal sign-in step, automatic checking and the option to explore. Profile details can wait. |
| Still waiting or timed out | Explain what to check in the terminal. Keep a path to check again. A timeout alone cannot prove there was no activity. |
| Usage observed, setup pending | Acknowledge arrival while the profile update finishes. Keep the confirmed usage if that update fails. |
| Sign-in expired | Offer sign-in with a return path to onboarding. Keep any known result accurate. |
| Setup complete | Keep [the build note](../../../../apps/web/components/app/onboarding/BuildNote.tsx) optional. After the survey step, offer Usage even when no post link exists. Only offer the post if its URL exists. |

[The audience control](../../../../apps/web/components/app/onboarding/UsageAudience.tsx) changes visibility explicitly. Following a link or skipping a step must leave that choice alone. Check [the handoff rule](rules.md#ruleconfirm-before-handoff) with a private profile, a missing post URL and a failed profile write.
