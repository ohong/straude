---
name: delete-comment
description: Audit and remove Straude code comments, preserve decisions, and shrink the comment lint baseline. Use for /delete-comment or a requested comment cleanup.
---

Run `bun run lint:comments --list` at the repo root. Limit edits to the requested paths. Inspect each match with its implementation and callers. Count each line comment once and each block once, including multiline blocks.

- Delete a tautology when the code already says it.
- Check stale claims against current behavior and remove them.
- For an excuse, confirm the workaround still exists. Search ohong/straude issues for a duplicate. With authorization, file a GitHub issue describing the failure and a verifiable fix, then remove the excuse. Otherwise report the proposed issue for approval.
- For a decision record, update the relevant entry in `docs/DECISIONS.md` or add one explaining the constraint and trade-off. Consolidate repeated decisions before removing the comments.

Preserve license headers, generated markers, shebangs, tool directives, string content and SQL COMMENT statements. Check JSX containers, empty catches and migration history before editing. Keep no-op migration versions present.

Review the diff before changing `scripts/comment-baseline.json`. For a file with only deletions from its comment inventory, copy the smaller inventory's digest from `--list`. Remove the entry at zero. Never add a path or bless replacement text. Run `bun run lint:comments`, `git diff --check` and the relevant behavior checks. Report category counts, remaining exceptions, issue links, decisions and comment-only lines removed.
