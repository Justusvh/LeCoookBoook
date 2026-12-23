# Regression tests

Run `node --test` from the repository root with Node.js 22 or newer. Tests use fake browser or Google services where needed.

For compact logs, use `node --test --test-reporter=dot`. Pass the relevant test file paths for a focused run during development.

| File names | What they exercise |
| --- | --- |
| `app-controls`, `dashboard-filters`, `recipe-editor`, `recipe-import*`, `recipe-save` | Browser controls, recipe browsing, editing, import, and saves |
| `recipe-units`, `cook-mode`, `cooking-history`, `shopping-list` | Ingredient amounts, cooking, and shopping |
| `cookbook-connection`, `cookbook-settings`, `recipe-service` | Browser sign-in, shared settings, and recipe storage |
| `neon-*` | Production API, database storage, photos, and Drive migration |
| `backend-auth` | Google identity verification shared with the Neon API |
| `apps-script-*` | Drive fallback identity, routes, and storage |
| `dev-refresh`, `stage-pages`, `version-stamp` | Reloading and release artifacts |

See the [frontend](../frontend/AGENTS.md), [Neon](../docs/neon.md), [Apps Script](../apps-script/AGENTS.md), and [build scripts](../scripts/AGENTS.md) guides for corresponding source entry points.
