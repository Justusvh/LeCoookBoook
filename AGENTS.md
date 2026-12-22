# Le CoookBoook

## Project documentation

Use the [development guide](docs/development.md) for local preview, tests, deployment setup, and recipe behavior.

## Repository map

[index.html](index.html) loads the browser app. [manifest.webmanifest](manifest.webmanifest) defines its home-screen install settings. [version.js](version.js) holds build metadata at the public URL used for release verification.

| Folder | Start here for |
| --- | --- |
| [frontend/](frontend/AGENTS.md) | Browser routes, recipe editor, shopping and cooking, styling, and public configuration |
| [assets/](assets/AGENTS.md) | App icons, page artwork, and built-in backgrounds |
| [apps-script/](apps-script/AGENTS.md) | Live cookbook catalog, Drive storage, and contributor sign-in |
| [backend/](backend/AGENTS.md) | Managed Node server for Google sign-in and Drive |
| [deploy/](deploy/AGENTS.md) | Managed backend service templates and smoke checks |
| [scripts/](scripts/AGENTS.md) | Build stamping and Pages staging |
| [.github/](.github/AGENTS.md) | GitHub Actions for tests and Pages releases |
| [tests/](tests/AGENTS.md) | Browser logic, storage contracts, and build regression tests |
| [docs/](docs/AGENTS.md) | Development, setup, and rollout guides |
| [vendor/](vendor/AGENTS.md) | Bundled emoji picker and data |

## Early development

Support only the current implementation and data formats. When replacing behavior, remove the superseded paths and their tests in the affected area. Breaking changes are allowed. Destructive changes to live data require separate authorization.

## Google Apps Script

Use `$cookbook-apps-script` for cookbook deploy requests, live recipe audits, and work on the cookbook's Apps Script web app. For live recipe data checks, use the [public catalog API](docs/apps-script.md#audit-published-recipes-without-the-ui).

## Finish a task

- **`finalise` / `finalize`** means check, commit, and push all intended project updates, clean up Git, then archive the current Codex chat.
- **`deploy`** means release all current intended updates and every previously finalised update still awaiting deployment. Complete the Git and live checks and keep the chat open for a deploy-only request.
- **`finalise and deploy`** means complete the Git and live checks for the same deployment scope before archiving. Pushing to `main` automatically triggers GitHub Pages.

### Git

1. Inspect the worktree, staged changes, and branch. Fetch the intended upstream, check for divergence, and review the outgoing commits. Review and stage all updates intended for delivery. Run `git diff --check` and `git diff --cached --check`. For app changes, run `node --test` with Node.js 22 or newer.
2. Commit any remaining intended changes. Reconcile divergence while preserving both sides' work, then review and check the result. Push to the intended upstream. For an explicit deploy, complete any prerequisite service rollout below before landing the updates on `origin/main` through the repository's normal delivery path. Use normal pushes and preserve unrelated edits, stashes, history, and other worktrees.
3. Refresh the upstream with `git fetch --prune <remote>` and verify it contains the intended commits. For finalisation, confirm the task worktree is clean and its delivery branch has no unpublished commits. Remove disposable worktrees and branches created for this task once they are clean, unused, and their work is safely on the remote. Preserve anything whose ownership or publication is unclear.

### Live deployment

1. Establish the full release scope before pushing the Pages release. Fetch `origin/main` and any delivery branches with known finalised updates awaiting deployment. Include those updates through the normal delivery path. Compare the intended release with the version running on each active component to identify pending changes. Check for pending Apps Script or managed Node changes even when Pages already serves a commit containing them.
2. Use the deployment guides from the release revision. If an active Apps Script web app needs an update, follow [the Apps Script guide](docs/apps-script.md) and release it at its existing `/exec` URL, before Pages when the frontend depends on the new script. For an active managed Node backend, follow [the backend rollout guide](docs/google-auth-drive.md#staging-and-production-rollout) and run `node deploy/smoke-check.mjs` with the production URLs and the configured public/private mode. Use the existing production setup and verify each changed component that serves the live app.
3. Track `Deploy static content to Pages` (`.github/workflows/static.yml`) for the release commit on `main`. Use the GitHub connector or Actions. For a commit already on `main`, reuse the successful release if it passes the live checks, or dispatch the workflow if a rebuild is needed.
4. Wait for the deployment to succeed, load [the live cookbook](https://justusvh.github.io/LeCoookBoook/), and compare the full `commit` in a cache-busted `version.js` against the release SHA. If another deployment has superseded it, verify the live SHA contains all intended frontend updates. Smoke-test the affected live behavior and report the URL and verified SHA. If a necessary rollout or check remains blocked, report the specific blocker and keep the chat open.

### Archive the chat

After all requested steps succeed, record the pushed commit and any deployment result in the chat. Then call `mcp__codex_app__set_thread_archived` with `archived: true` and the current chat's `CODEX_THREAD_ID` as `threadId`. If the tool is unavailable, the current chat cannot be identified, or archiving fails, report the blocker.
