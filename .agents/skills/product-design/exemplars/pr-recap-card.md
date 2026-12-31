# Decision — Share the card and keep access checks in its callers

| Field | Record |
| --- | --- |
| Status | Accepted for the two recap surfaces in [PR #232](https://github.com/ohong/straude/pull/232). |
| Scope | Public recap page and signed-in card preview. |
| Decision | Render both with RecapCard. Keep fetching, authorization and interactive controls in their callers. Preserve each context's label, dimensions and semantics. |
| Rationale | Two copies of the stats and highlight markup drifted independently. Sharing the renderer makes updates consistent without joining their data paths. |
| Evidence | [Shipped change](https://github.com/ohong/straude/commit/6401193fc853ab668195a1c236bd69382ca0e225), [shared card](../../../../apps/web/components/app/recap/RecapCard.tsx), [public page](../../../../apps/web/app/recap/%5Busername%5D/page.tsx), [owner preview](../../../../apps/web/components/app/recap/RecapPage.tsx). |
| Exceptions | The signed-in preview has a named region. The public page checks visibility and can return not found. The weekly review loads separately. |
| Bad example | Fetch the owner's private comparison inside the shared card, or add link sharing to every preview. |
| Good example | Pass authorized card data into the renderer. Keep the preview's region label and the public page's size. |
| Assumptions | Both callers need the same card facts. Revisit the boundary if their populations or calculations diverge. |
| Open decisions | [Which short label should describe dollar estimates?](../references/coverage-gaps.md#metric-label) |

Repeat [the audience check](../references/rules.md#ruleshare-by-audience). A visual match alone cannot establish that a private recap stays private.
