# Le CoookBoook

`main` is the production branch. GitHub Pages serves the browser app and the Neon Function serves the catalog, accounts, and shared writes. Keep the Drive deployment and rollback branch available for recovery.

## Project documentation

Start with the [README](README.md) for using the cookbook, the [development guide](docs/development.md) for local preview and tests, or the [documentation index](docs/AGENTS.md) for rollout and recovery guides.

## Cookbook skills

The project skills live in [`.agents/skills/`](.agents/skills/). Open the checkout containing these files. If your agent does not discover skills automatically, read the matching guide directly. The workflows below apply in every checkout. Credentials, local environment files and service access are configured separately.

| Request | Skill |
| --- | --- |
| Local preview or refresh | [`$cookbook-local-preview`](.agents/skills/cookbook-local-preview/SKILL.md) |
| Finalise or finalize | [`$cookbook-finalise`](.agents/skills/cookbook-finalise/SKILL.md) |
| Deploy, including finalise and deploy together | [`$cookbook-deploy`](.agents/skills/cookbook-deploy/SKILL.md) |
| Read-only recipe and catalog audits | [`$cookbook-catalog-audit`](.agents/skills/cookbook-catalog-audit/SKILL.md) |
| Preserved Drive service and Apps Script releases | [`$cookbook-apps-script`](.agents/skills/cookbook-apps-script/SKILL.md) |

Use the Neon checkout for active development and run commands from its root. If this workspace has separate worktrees, `LeCoookBoook-neon/` is the active checkout and `LeCoookBoook/` is for work explicitly targeting the Drive recovery branch.

## Repository map

[index.html](index.html) loads the browser app in script order. [manifest.webmanifest](manifest.webmanifest) defines its home-screen install settings. [version.js](version.js) is the local build metadata template and the published release verification file. [neon.ts](neon.ts) declares the cookbook Function and photo bucket. [package.json](package.json) and [package-lock.json](package-lock.json) pin the backend and test dependencies.

Read the `AGENTS.md` in the folder you are working in and any nested guides along the way.

| Folder | Start here for |
| --- | --- |
| [frontend/](frontend/AGENTS.md) | Browser routes, recipe editor, shopping and cooking, styling, and public configuration |
| [assets/](assets/AGENTS.md) | App icons, page artwork, and built-in backgrounds |
| [neon/](neon/AGENTS.md) | Production API, Postgres schema and recipe storage, sign-in, photos, and Drive migration tools |
| [apps-script/](apps-script/AGENTS.md) | Drive fallback catalog, storage, and contributor sign-in |
| [backend/](backend/AGENTS.md) | Previous managed Node server for Google sign-in and Drive |
| [deploy/](deploy/AGENTS.md) | Service templates and smoke checks for the previous managed Node backend |
| [scripts/](scripts/AGENTS.md) | Pages staging, release stamping, and Apps Script release preparation |
| [.github/](.github/AGENTS.md) | GitHub Actions for tests and Pages releases |
| [tests/](tests/AGENTS.md) | Browser logic, storage contracts, and build regression tests |
| [docs/](docs/AGENTS.md) | Development, setup, and rollout guides |
| [vendor/](vendor/AGENTS.md) | Bundled emoji picker and data |

Git ignores the generated `_site/` build, installed `node_modules/`, and local environment and deployment files. The [staging script](scripts/stage-pages.cjs) lists exactly what Pages publishes.

## When to test

Run tests only when the user requests `finalise` (`finalize`), `deploy`, or both. During iteration, review the changes and update test coverage as needed. Defer full suites, individual tests, manual browser checks, and smoke tests until the [finish workflow](#finish-a-task). A local preview request opens the app for the user without starting a test pass.

## Local preview

For `local preview` requests, run `node scripts/preview.mjs` from this worktree and open [the local cookbook](http://127.0.0.1:8000/). `npm run preview` starts the same launcher. It stages the current frontend and runs the current Neon backend against `cookbook-staging`. Restart it after editing to pick up the latest files. [Preview setup](docs/neon.md#stage-and-preview)

## Early development

Support only the current implementation and data formats. When replacing behavior, remove the superseded paths and their tests in the affected area. Breaking changes are allowed. Destructive changes to live data require separate authorization.

## Production and fallback audits

Use the [Neon public catalog API](docs/neon.md#verify-the-live-neon-cookbook) for production recipe audits. Use the [Drive fallback guide](docs/apps-script.md) and `$cookbook-apps-script` when inspecting, changing, or deploying the preserved Apps Script service. The [rollback procedure](docs/neon.md#drive-migration-and-rollback) covers reconciling data when switching back to Drive.

## Finish a task

- **`finalise` / `finalize`** means check, commit, and push all intended project updates, clean up Git, then archive the current Codex chat.
- **`deploy`** means release all current intended updates and every previously finalised update still awaiting deployment. Complete the Git and live checks and keep the chat open for a deploy-only request.
- **`finalise and deploy`** means complete the Git and live checks for the same deployment scope before archiving. Pushing to `main` automatically triggers GitHub Pages.

### Git

1. In one review pass, inspect the worktree, staged and untracked changes, branch/upstream state, and outgoing commits. Fetch the intended upstream once, then check divergence and review the outgoing commits. Preserve unrelated work. Stage all intended updates after reviewing them. Run `git diff --check` and `git diff --cached --check`; for app changes, run the [full regression suite](docs/development.md#regression-tests) with `node --test` on Node.js 22 or newer. Batch independent read-only checks together. Reuse installed dependencies when the lockfile is unchanged; run `npm ci` only when dependencies are absent or the lockfile changed.
2. Commit any remaining intended changes. Reconcile divergence while preserving both sides' work, then review and check the result. Push to the intended upstream. For an explicit deploy, complete any prerequisite service rollout below before landing the updates on `origin/main` through the repository's normal delivery path. Use normal pushes and preserve unrelated edits, stashes, history, and other worktrees.
3. Refresh the upstream once with `git fetch --prune <remote>` after pushing and verify it contains the intended commits. For finalisation, confirm the task worktree is clean and its delivery branch has no unpublished commits. Remove disposable worktrees and branches created for this task once they are clean, unused, and their work is safely on the remote. Preserve anything whose ownership or publication is unclear.

### Live deployment

1. Establish the full release scope before pushing the Pages release. Fetch `origin/main` and any delivery branches with known finalised updates awaiting deployment. Include those updates through the normal delivery path. Compare the intended release with the live Neon Function and Pages build, including any Function or schema changes that Pages already contains.
2. Follow the [Neon rollout guide](docs/neon.md#production-rollout) from the release revision. Apply any required schema changes and release the Function before Pages when the frontend depends on those changes. If an authorized rollback changes the active backend, follow the corresponding [Apps Script](docs/apps-script.md) or [managed Node](docs/google-auth-drive.md#staging-and-production-rollout) guide.
3. Track `Deploy static content to Pages` (`.github/workflows/static.yml`) for the release commit on `main`. Use the GitHub connector or Actions. For a commit already on `main`, reuse the successful release if it passes the live checks, or dispatch the workflow if a rebuild is needed.
4. Wait for the deployment to succeed, load [the live cookbook](https://justusvh.github.io/LeCoookBoook/), and compare the full `commit` in a cache-busted `version.js` against the release SHA. If another deployment has superseded it, verify the live SHA contains all intended frontend updates. Smoke-test the affected live behavior and report the URL and verified SHA. If a necessary rollout or check remains blocked, report the specific blocker and keep the chat open.

### Archive the chat

After all requested steps succeed, record the pushed commit and any deployment result in the chat. Then call `mcp__codex_app__set_thread_archived` with `archived: true` and the current chat's `CODEX_THREAD_ID` as `threadId`. If the tool is unavailable, the current chat cannot be identified, or archiving fails, report the blocker.
