---
name: cookbook-finalise
description: Finalise or finalize Le CoookBoook work when requested, including Git delivery, verification and archiving. For a combined finalise and deploy request, coordinate with cookbook-deploy. A review branch push alone is a separate task.
---

# Finalise cookbook work

Use the selected worktree's [finish workflow](../../../AGENTS.md#finish-a-task). Honour the requested delivery branch. Pushing `main` triggers Pages. A review branch stays separate unless the user requests its release.

1. Inspect staged, unstaged and untracked changes, upstream divergence and outgoing commits. Identify the intended updates and preserve unrelated work. For a combined release, follow [cookbook-deploy](../cookbook-deploy/SKILL.md) before pushing to `main`. Do the shared Git and regression steps once.
2. Follow the [Git checklist](../../../AGENTS.md#git), including both whitespace checks. For app changes run the [full regression suite](../../../docs/development.md#regression-tests) with `node --test` on Node.js 22 or newer. Resolve failures and review the final diff before delivery.
3. Commit intended changes, reconcile upstream changes and push normally. Fetch again and confirm that the remote contains the intended commits. Confirm the delivery branch has no unpublished commits and report any remaining local changes. Keep review branches, recovery worktrees and unrelated work intact.
4. Record the pushed commit and any deployment result. Only after all requested steps succeed, follow [Archive the chat](../../../AGENTS.md#archive-the-chat). If archiving is unavailable, report that separately from the Git result. Leave the chat open if delivery or a requested deployment is blocked.
