# Web UI before the design system

Snapshot of [031872a](https://github.com/ohong/straude/tree/031872ad1743c2e08ae945d60a9413c0723de594/apps/web), before moving any components. Counts cover the 182 TSX files in `apps/web/app` and `apps/web/components`. They count source sites, so a row repeated for 50 people counts once.

## What shipped

Next.js App Router and React 19 share one Tailwind v4 entry in `app/globals.css`. The root layout loads Inter and JetBrains Mono. Theme bootstrap sets `html[data-theme]` before hydration. Light and dark app colors, a fixed landing palette and responsive shell dimensions live in global CSS. Admin scopes its own chart and card variables. `cn` combines conditional classes and resolves utility conflicts with tailwind-merge.

| Shared UI | Importing files | JSX sites | Where to check |
| --- | ---: | ---: | --- |
| Button | 18 | 45 | Sign-in, consent choices, form actions |
| Avatar | 16 | 24 | Leaderboard rows, profiles, inbox |
| Input | 7 | 14 | Email and profile fields |
| Skeleton | 7 | 96 | Route loading and deferred panels |
| Textarea | 4 | 5 | Profile, messages, usage import, company suggestions |
| Badge | 3 | 7 | Ranks and levels |
| CountryPicker | 1 | 1 | Settings, including keyboard selection and clearing |

## Where decisions drift

- Of 119 native button sites, many are navigation filters, icon triggers or inline actions. Those have different semantics and geometry from Button. The consent popup does restyle both shared Buttons. Level labels repeat the same Badge treatment on desktop and mobile.
- The company suggestion dialog repeats the same compact input classes three times. Input and Textarea duplicate their border, focus, error and description logic. MentionInput has a separate job managing completion and the caret.
- Source contains 46 `rounded-[4px]` and 16 `text-[10px]` utilities. Forty-two raw hex color utilities occur in Badge, PrometheusTable, invitation and stats pages, and the share-asset gallery. Rank gradients are shared UI. Chart series, image renderers and fixed artwork need their own contrast checks before reuse. The recap strip's 3px gap is geometry.
- [#241](https://github.com/ohong/straude/pull/241) names the affected object and recovery action in errors. [#244](https://github.com/ohong/straude/pull/244) offers the next step only after the first sync is confirmed. [#232](https://github.com/ohong/straude/pull/232) shares the recap renderer while preserving different public and private contexts.
