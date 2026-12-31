# Browser app

[index.html](../index.html) loads the browser scripts in dependency order. Start with [app.js](app.js) for hash routes, page rendering, settings and sign-in controls, and save flows. [styles.css](styles.css) contains the layout, responsive rules, and themes.

| Area | Entry points |
| --- | --- |
| Recipe editing, import, and images | [forms.js](forms.js), [recipeImport.js](recipeImport.js), [recipePhotos.js](recipePhotos.js), [emojiPicker.js](emojiPicker.js) |
| Servings and measures | [recipeUnits.js](recipeUnits.js) scales and converts amounts. [inventory.js](inventory.js) supplies ingredient reference data. |
| Shopping and cooking | [shoppingList.js](shoppingList.js) groups ingredient amounts and handles the shopping checklist. [cookSession.js](cookSession.js) stores dish progress and coordinates timers. [mealSchedule.js](mealSchedule.js) estimates the shared finish and step order. [cookMealView.js](cookMealView.js) renders dish tabs, recipe selection and shared ingredients. [cookMode.js](cookMode.js) handles steps, alarms and wake lock. [recipeSchedule.js](recipeSchedule.js) validates recipe steps and dependencies. |
| Preferences and settings | [inventory.js](inventory.js) stores preferences, favourites, and cooking history in the browser. [cookbookSettings.js](cookbookSettings.js) defines recipe categories, meat types, and recipe card stripe colours. |
| Recipes and service requests | [recipeService.js](recipeService.js) handles recipe data and persistence. [cookbookConnection.js](cookbookConnection.js) handles server sign-in, API calls, and public catalog caching and synchronization. |
| Public configuration | [config.js](config.js) holds the Neon URL, appearance defaults, privacy policy URL, and optional legacy guest favourites scope. |
| Installation and build information | [appInstall.js](appInstall.js), [versionBadge.js](versionBadge.js), [devRefresh.js](devRefresh.js) |

The production Pages build injects `neonBackendUrl` into its staged copy of `config.js`. With the URL unset, the app uses browser storage. `legacyGuestFavouritesScope` keeps existing signed-out hearts under the same browser key when the build supplies it. The [Neon store](../neon/store.mjs) also imports `cookbookSettings.js`. Use the preserved Drive revision for fallback builds. [Neon guide](../docs/neon.md) · [Drive fallback](../docs/apps-script.md)

Preserve independent public catalog loading and session restoration. See the [development guide](../docs/development.md#recipe-and-preference-behavior) for expected recipe behavior and the [test map](../tests/AGENTS.md) for regression coverage.

When adding a runtime file, update the [Pages file list](../scripts/stage-pages.cjs) and its consumer. Browser markup uses URLs relative to the page. CSS asset URLs and dynamic imports resolve relative to the stylesheet or script.
