# Maintaining product-design

[Root instructions](../../../AGENTS.md) trigger [SKILL.md](SKILL.md). Resolve the mode there first. Open the relevant surface or copy reference, then use its links to inspect the running behavior and source. Follow the [web UI guide](../../../apps/web/components/ui/ui-skill.md) for controls and tokens. Load exemplars only when their trade-off applies.

## Keep one owner per decision

- Leave P1–P5 with [design-principles](../design-principles/SKILL.md). Keep name choices in [glossary](references/glossary.md), review IDs in [rules](references/rules.md), and unresolved choices in [coverage gaps](references/coverage-gaps.md).
- Keep behavior in the component, token values in its stylesheet and caller guidance in its adjacent Markdown file. When the API changes, update the example and the index in the same change.
- For a new judgment, collect the actual decision, alternatives and contrary examples from code, history and human review. Use the [decision record](exemplars/pr-recap-card.md) fields. Keep proposed, accepted and rejected distinct. A merged patch proves that case shipped. It cannot establish a general preference on its own.
- Oscar resolves open product choices. Record the answer, scope, date and evidence before promoting a proposal. Keep stable IDs when clarifying the same rule. Retire a replaced ID with a pointer to its successor.
- Add a mechanical check only for an observable violation with a consistent correction. Check a real violation and a legitimate neighboring case against [the web lint rules](../../../apps/web/components/ui/lint.mjs). Leave subjective or exception-heavy calls in prose.

## Validate a change

1. Follow every changed relative link from its containing file. Check the cited handler, component props and user-facing term against current code. Use a commit permalink for historical evidence.
2. For a routing change, verify retrieval and application separately. With permission for a fresh agent, give it an ordinary UI task without naming the skill or expected result. Record the files it actually read and the decision it made in the PR. When delegated work is unavailable, report a manual walk-through as such.
3. Run web lint for component or rule changes. For visible changes compare the same data, state, theme and viewport before and after. Show what was simulated and what the comparison cannot establish.

The decision and rule formats follow [Vercel's product design workflow](https://vercel.com/blog/teaching-agents-product-design-at-vercel). Keep the evidence specific to Straude.
