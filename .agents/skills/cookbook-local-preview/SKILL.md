---
name: cookbook-local-preview
description: Start or refresh a local Le CoookBoook preview for the user to try the current checkout against cookbook-staging. Use for local preview requests during development.
---

# Preview the cookbook locally

Read [AGENTS.md](../../../AGENTS.md#local-preview) and run commands from the active Neon checkout. A review branch can be previewed directly, including uncommitted changes.

1. Use Node.js 22 or newer. Install dependencies with `npm ci` if needed. The launcher expects the ignored `.env.local` for `cookbook-staging`. Follow [staging setup](../../../docs/neon.md#stage-and-preview) for missing configuration. A preview request alone does not authorize provisioning, migration or production access. Keep environment values private.
2. Run `node scripts/preview.mjs` or `npm run preview`. The launcher stages a snapshot and serves the local Function with staging data. After edits, restart the preview process for this checkout to pick up the changes. If port 8000 is occupied, identify the process and working directory before stopping anything.
3. Leave the launcher running. Open [the cookbook](http://127.0.0.1:8000/) or the requested route and share the URL. If the user is already working in the preview, preserve their tab and tell them when to refresh. Saves affect the shared staging data.

A preview is for the user to try. Defer automated tests, browser checks and smoke tests under the [testing rule](../../../AGENTS.md#when-to-test).
