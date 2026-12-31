# Building Straude web UI

Start with the job and the nearest shipped screen. For product decisions, copy or review, follow [product-design](../../../../.agents/skills/product-design/SKILL.md). For a control, open its guide below and read the linked source before changing a caller. Import from `@/components/ui/Name`. Each directory's `index.tsx` is the public entry point.

| Task | Start here | Caller owns |
| --- | --- | --- |
| Submit, confirm or navigate with a prominent link | [Button](Button/Button.md) | Action, pending state, destination |
| Enter one value | [Input](Input/Input.md) | Label, constraints, error text |
| Compose a message or paste usage JSON | [Textarea](Textarea/Textarea.md) | Submission keys, limits, draft |
| Choose a profile country | [CountryPicker](CountryPicker/CountryPicker.md) | Selected code and persistence |
| Identify a builder | [Avatar](Avatar/Avatar.md) | Name, link and fallback |
| Show a rank or level | [Badge](Badge/Badge.md) | Eligibility, number and interactivity |
| Reserve space during a read | [Skeleton](Skeleton/Skeleton.md) | Shape, loading announcement and exit state |

## Use the same tokens as the screen

[styles.css](styles.css) supplies the Tailwind v4 theme through [globals.css](../../app/globals.css). The [root layout](../../app/layout.tsx) loads fonts and applies the [theme](../../lib/theme.ts) before hydration. Use semantic classes so changing the theme updates the screen without a second render.

| Decision | Use |
| --- | --- |
| App surfaces | `bg-background text-foreground` for the page, `bg-subtle` for secondary surfaces, `border-border` for separators, `text-muted` for supporting text. Pair `bg-accent` with `text-accent-foreground`. Errors use `text-error` and words. |
| Fixed palettes | Keep `landing-*` for the fixed dark landing surface, `stats-*` for the stats card and `--admin-*` inside `.admin-shell`. Rank stops belong to Badge. Avoid importing a fixed palette into a theme-aware form. |
| Type and numbers | Inherit Inter for prose. Use `font-mono tabular-nums` for aligned readings, `text-sm` for supporting UI and `text-2xs` only for compact markers such as tiny avatar initials. |
| Space and shape | Use the 0.25rem spacing scale, including half steps. Use `--app-page-padding-x` inside the app shell. Prefer `rounded-(--radius-control)` on controls and the existing shadow scale for elevated surfaces. The large stats shadow belongs to that card. |
| Motion | Use `duration-(--duration-control)` for control feedback. Keep panel timing, landing entrance and ticker timing in the stylesheet. Preserve the reduced-motion behavior in globals.css. |

## Compose or extend

- Pass layout such as `w-full`, `mt-3` or `flex-1` to a control. Choose a documented variant for appearance. If two callers need the same treatment, add it once in the component, update its guide and check both callers.
- Keep the actual element appropriate to the task. A link navigates, a button acts, and a native select or hidden field can stay native. Use the existing Base UI primitives for dialogs. Keep domain behavior such as mentions in the feature that owns it.
- Split parts when they have a job of their own, as in CountryPicker's list. Keep a single-element wrapper in one file. When adding a shared control, add its guide to the table above.
- Add new roles to [styles.css](styles.css) with both themes where needed. A chart series, computed position or image renderer can require a separate value. Check its actual output before treating it as a reusable web token.

## Check the result

Run `bun run lint:ci` at the repo root. [The ESLint rules](lint.mjs) catch literal hex utilities and direct style colors, spacing with an exact scale equivalent, selected shared type/radius literals, appearance overrides and distinctive copies of Button, Input or Textarea. They inspect common class expressions and shared style maps. They cannot determine the intent of a custom control or resolve every computed class.

Check the changed state on a narrow screen and at desktop width, with both themes where applicable. Tab through the action and its failure path. Check the rendered result even when lint passes.
