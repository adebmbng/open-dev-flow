---
name: workflow-implementation-review
description: Review the selected implementation PR links with Claude Code's code-review skill and any installed review skills, address actionable feedback, and save the results to shared context.
---

# Review implementation PRs

Use the PR links in the handoff as the exact review scope, whichever GitHub owner or organization they belong to; they override any organization or repository scope in the review skills. In a Claude Code session, the minimum review is Claude Code's `code-review` skill, run through the Skill tool for each link as the handoff specifies.

The installed `auto-review-pr` and `code-review` skill files are required only when a link belongs to the `bfi-finance` organization. When the handoff includes installed `auto-review-pr` or `code-review` skill instructions, also apply them completely for each link. Invoke the native skill when available; the supplied skill text is authoritative when the native command is not discoverable. Follow their review criteria, rewrite findings in the specified human tone, and attempt the optional GIPHY step when configured. Record whether GIFs were used or unavailable. When none are included, the Claude Code `code-review` run is sufficient; in other agents, follow the direct review instruction in the handoff. Keep the findings in the shared artifact.

Do not search for unrelated PRs. Follow the workspace instruction not to use Superpowers skills; use an available isolated worktree mechanism instead. Preserve the implementation worktree and do not remove it during review cleanup. If a required skill, required tooling, GitHub access, or safe review isolation is unavailable, report the limitation rather than claiming a review occurred.

When included, the auto-review-pr workflow can submit GitHub reviews and comments. Follow the handoff PR scope and repository permissions. An author may not be able to approve their own PR; report that outcome rather than claiming approval. Respect existing repository instructions and never merge automatically.

Inspect outstanding review feedback and the approved plan. Address actionable feedback in the implementation worktree, run suitable checks, and record changes, commits, actual results, and unresolved or disputed feedback. Push fixes and resolve addressed review threads when the repository workflow and permissions allow, after confirming the fix. Do not claim checks passed when they did not run.

Produce the requested shared `implementation-review` artifact automatically, including PR URLs, reviewed head SHA, review skills run, findings with evidence, feedback disposition, changes and checks, review submission status, and remaining gaps. Work interactively with the engineer and do not start another stage automatically.
