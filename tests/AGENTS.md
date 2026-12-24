# Regression tests

Run `npm ci` from the repository root with Node.js 22 or newer, then run `npm test`. The suite includes the Neon store SQL tests, which use the pinned PGlite package and an embedded Postgres database. GitHub Actions runs the same suite in the [test](../.github/workflows/test.yml) and [Pages](../.github/workflows/static.yml) workflows.

For compact logs, use `node --test --test-reporter=dot`. To run one suite, pass its path, for example `node --test tests/recipe-service.test.cjs`.

| File names | What they exercise |
| --- | --- |
| `app-controls`, `dashboard-filters` | App controls, permissions, ratings, preferences, and recipe filtering |
| `recipe-editor`, `recipe-import*`, `recipe-photos`, `recipe-save` | Recipe entry, import, photo processing, and save flows |
| `recipe-units`, `cook-mode`, `cooking-history`, `shopping-list` | Ingredient measures, cooking, and shopping |
| `cookbook-connection`, `cookbook-settings`, `recipe-service` | Browser sessions, catalog caching and refresh, recipe storage, and fixed recipe classifications |
| `neon-handler`, `neon-store`, `neon-photos` | Production API, database storage, uploads, and photo processing |
| `neon-export-private` | Owner-only Drive data export for the Neon migration |
| `backend-auth` | Google identity verification shared with the Neon API |
| `apps-script-*` | Drive fallback identity, routes, and storage |
| `dev-refresh`, `stage-pages`, `version-stamp` | Administrator refresh, Pages file staging, and build metadata |

See the [frontend](../frontend/AGENTS.md), [Neon](../docs/neon.md), [Apps Script](../apps-script/AGENTS.md), and [build scripts](../scripts/AGENTS.md) guides for corresponding source entry points.
