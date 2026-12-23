# Browser app

[index.html](../index.html) loads the browser scripts in dependency order. Start with [app.js](app.js) for hash routes, page rendering, settings and sign-in controls, and save flows. [styles.css](styles.css) contains the layout, responsive rules, and themes.

| Area | Entry points |
| --- | --- |
| Recipe editing, import, and images | [forms.js](forms.js), [recipeImport.js](recipeImport.js), [recipePhotos.js](recipePhotos.js), [emojiPicker.js](emojiPicker.js) |
| Servings and measures | [recipeUnits.js](recipeUnits.js) scales and converts amounts. [inventory.js](inventory.js) supplies ingredient reference data. |
| Shopping and cooking | [shoppingList.js](shoppingList.js) handles the shopping checklist. [cookMode.js](cookMode.js) handles the step view, timers, and wake lock. |
| Preferences and settings | [inventory.js](inventory.js) stores preferences, favourites, and cooking history in the browser. [cookbookSettings.js](cookbookSettings.js) normalizes shared categories and meat colors. |
| Recipes and service requests | [recipeService.js](recipeService.js) handles recipe data and persistence. [cookbookConnection.js](cookbookConnection.js) handles server sign-in, API calls, and public catalog caching and synchronization. |
| Public configuration and direct Drive sign-in | [config.js](config.js) holds service URLs and appearance defaults. [driveOAuthCache.js](driveOAuthCache.js) handles the browser token cache for direct Drive. |
| Installation and build information | [appInstall.js](appInstall.js), [versionBadge.js](versionBadge.js), [devRefresh.js](devRefresh.js) |

The production Pages build injects `neonBackendUrl` into its staged copy of `config.js`. With server URLs unset, a local preview offers browser storage and direct Drive. See the [Neon guide](../docs/neon.md) for the production API and storage and the [Apps Script folder guide](../apps-script/AGENTS.md) for the Drive fallback. The [Neon store](../neon/store.mjs) and [older managed Drive backend](../backend/catalog.mjs) also import `cookbookSettings.js`.

Preserve independent public catalog loading and session restoration. See the [development guide](../docs/development.md#recipe-and-preference-behavior) for expected recipe behavior and the [test map](../tests/AGENTS.md) for regression coverage.

When adding a runtime file, update the [Pages file list](../scripts/stage-pages.cjs) and its consumer. Browser markup uses URLs relative to the page. CSS asset URLs and dynamic imports resolve relative to the stylesheet or script.
