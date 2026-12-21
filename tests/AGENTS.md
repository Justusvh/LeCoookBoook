# Regression tests

Run `node --test` from the repository root with Node.js 22 or newer. Tests use fake browser or Google services where needed.

| File names | What they exercise |
| --- | --- |
| `app-controls`, `dashboard-filters`, `recipe-editor`, `recipe-import*`, `recipe-save` | Browser controls, recipe browsing, editing, import, and saves |
| `recipe-units`, `cook-mode`, `cooking-history`, `shopping-list` | Ingredient amounts, cooking, and shopping |
| `cookbook-connection`, `cookbook-settings`, `recipe-service` | Browser sign-in, shared settings, and recipe storage |
| `apps-script-*` | Apps Script identity, routes, and Drive data |
| `backend-*`, `storage-credentials` | Managed Node server and its Google integration |
| `dev-refresh`, `stage-pages`, `version-stamp` | Reloading and release artifacts |

See the [frontend](../frontend/AGENTS.md), [Apps Script](../apps-script/AGENTS.md), [managed backend](../backend/AGENTS.md), and [build scripts](../scripts/AGENTS.md) guides for corresponding source entry points.
