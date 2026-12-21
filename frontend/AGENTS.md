# Browser app

[index.html](../index.html) loads the scripts in dependency order. Start with [app.js](app.js) for routes, page rendering, and save flows, and [styles.css](styles.css) for layout and themes.

| Area | Entry points |
| --- | --- |
| Recipe editing, import, and images | [forms.js](forms.js), [recipeImport.js](recipeImport.js), [recipePhotos.js](recipePhotos.js), [emojiPicker.js](emojiPicker.js) |
| Servings, ingredient measures, shopping, and cooking | [recipeUnits.js](recipeUnits.js), [inventory.js](inventory.js), [shoppingList.js](shoppingList.js), [cookMode.js](cookMode.js) |
| Shared settings and recipe storage | [cookbookSettings.js](cookbookSettings.js), [recipeService.js](recipeService.js) |
| Sign-in and service selection | [config.js](config.js), [cookbookConnection.js](cookbookConnection.js), [driveOAuthCache.js](driveOAuthCache.js) |
| Installation and build information | [appInstall.js](appInstall.js), [versionBadge.js](versionBadge.js), [devRefresh.js](devRefresh.js) |

The [managed backend catalog](../backend/catalog.mjs) also imports `cookbookSettings.js`, which loads `inventory.js` in Node. For the other storage boundary, start with the [Apps Script guide](../apps-script/AGENTS.md). See the [test map](../tests/AGENTS.md) for browser and service regression tests.

When adding a runtime file, update the [Pages file list](../scripts/stage-pages.cjs) and its consumer. Browser markup uses URLs relative to the page. CSS asset URLs and dynamic imports resolve relative to the stylesheet or script.
