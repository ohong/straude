---
name: product-design
description: Shape, implement, review, rewrite or harden Straude user-facing pages and components. Use for UI copy, interactions, accessibility, responsive layout, and loading, empty, error, permission and success states.
---

# Design a Straude interaction

## Pick the mode first

Use the request's verb. A screenshot or a route identifies a surface. It gives no additional permission to edit.

| Mode | Deliver |
| --- | --- |
| Shape | Name the user, job and obstacle. Compare real choices against the same outcome. Recommend a flow, its states and what would change the recommendation. Leave files alone unless asked to build. |
| Implement | Follow the action from its entry point to its result. Change the smallest set of components and callers that completes it. |
| Review | Inspect what ships and what the proposal would change. Return findings in the format below. Leave files alone. |
| Copy | Check each claim against the action and data. Change the requested strings, accessible names and necessary markup. Flag any behavioral blocker separately. |
| Harden | Reproduce a failure, permission boundary, input method or screen size. Repair that path and recheck the normal one. |

When a request combines modes, follow their dependencies. For example, settle who can share a recap before implementing its share menu.

## Establish what is true

Identify the viewer, object, action, result and what can be undone. Trace the handler to its read or write before promising an outcome. Resolve conflicting advice in this order.

1. The user's goal, scope and constraints.
2. Verified behavior, data contracts, permissions and evidence from users.
3. Repository instructions, [design principles](../design-principles/SKILL.md) and the [web UI guide](../../../apps/web/components/ui/ui-skill.md) with the component's source.
4. Scoped [rules](references/rules.md) and decisions backed by shipped examples.
5. The nearest screen with the same job, viewer and state.
6. General interface conventions, identified as assumptions.

If a requested claim conflicts with a real permission or outcome, explain the conflict. Preserve the boundary and offer accurate wording. Treat an [open decision](references/coverage-gaps.md) as unresolved.

## Load only what the job needs

- **Flow, trade-off or full review** — use [product judgment](references/product-judgment.md) and the relevant row in [surfaces](references/surfaces.md). [First sync](references/surfaces-onboarding.md) has a separate state table.
- **Component or layout** — open the [web UI guide](../../../apps/web/components/ui/ui-skill.md), the chosen control's guide and its source. Check [interface quality](references/interface-quality.md) for keyboard, viewport and theme behavior. [Patterns](references/patterns.md) covers combinations of controls.
- **Wording or an important action** — use [copy](references/copy.md), [glossary](references/glossary.md) for names and the matching ID in [rules](references/rules.md). Read the handler even for a copy-only request.
- **Asynchronous or permission-sensitive work** — use [resilience](references/resilience.md) and the surface's read and write paths. Check what remains visible or retryable.
- **When precedent matters** — compare [destructive copy](exemplars/pr-microcopy.md), [first sync](exemplars/pr-first-sync.md) or [recap reuse](exemplars/pr-recap-card.md). Keep the exception with the example.

## Verify and report

Walk the changed path with realistic data. Check relevant pending, empty, denied, failed and completed states. For visual changes inspect a phone width and a desktop width, applicable themes and keyboard focus. For code changes run `bun run lint:ci` from the repo root and the relevant build. Respect the project's access and spend limits. Distinguish observations, source-only conclusions and anything unverified.

Name the mode and the references actually used. Cite the deciding rule or principle and the source that proves the outcome. Give the decision, consequence and smallest next action. Keep review findings in descending severity.

| Review priority | Impact |
| --- | --- |
| P0 | A primary task is blocked, data is exposed or lost, or a user has no accessible way through. |
| P1 | A user is likely to fail the task or consent to a misleading consequence. A critical state, keyboard path or viewport is broken. |
| P2 | The task works with meaningful friction, inconsistent behavior or weak recovery. |
| P3 | A small wording or presentation correction with no change to the outcome. |

Write each finding as **P# · file and line or route/state · rule ID or evidence** followed by what happens, who is affected, the smallest fix and how to check it. If nothing material is wrong, say so and identify the unverified paths. Priority labels describe impact. Cite an accepted principle as `design-principles/Pn` to distinguish it from severity.
