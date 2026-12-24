# Le CoookBoook development guide

GitHub Pages serves the static frontend from `main`. The production Neon Function handles Google sign-in and reads and writes recipes in Postgres. Published photos load from Object Storage. The [README](../README.md) is the user guide, and the [repository map](../AGENTS.md#repository-map) points to code and folder guides.

## Local preview and tests

Run the local Neon preview from the repository root with Node.js 22 or newer and the staging environment files in place.

```sh
npm run preview
```

Run `node scripts/preview.mjs` to start the same launcher directly.

Open the [local cookbook](http://127.0.0.1:8000/) or [shopping list](http://127.0.0.1:8000/#/shopping-list). The launcher builds a fresh Pages snapshot and serves the current backend. Recipe saves and preference changes use `cookbook-staging`. Stop with Ctrl+C, rerun the command, and reload the tab to pick up subsequent edits. [Neon staging](neon.md#stage-and-preview) · [Contributor sign-in](neon.md#contributor-sign-in)

Run the regression tests from the repository root with Node.js 22 or newer.

```sh
npm ci
node --test
```

GitHub Actions runs the same commands on pushes and pull requests. The regular suite uses simulated services. To run the opt-in SQL tests without a live database, set `COOKBOOK_PGLITE_MODULE` to the absolute path or file URL of a locally installed `@electric-sql/pglite` entry point and run `node --test tests/neon-store.test.mjs`. [Test coverage by area](../tests/AGENTS.md)

The bottom-left badge shows the release version, such as `v0.2.01`. Hover for build details or select the published badge to open its commit.

A connected cookbook administrator can use **Settings → Developer → Dev: Refresh app** to reload the latest app page, scripts, styles, and loaded local assets on the current route. It preserves authorization and saved data. If a refresh fails, the current page shows an error and allows a retry.

## Deploy to GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions** on the repository. The workflow **Deploy static content to Pages** publishes the live cookbook on pushes to `main` and can be dispatched manually from `main`. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Workflow](../.github/workflows/static.yml) · [Live cookbook](https://justusvh.github.io/LeCoookBoook/)

Configure the public build inputs under **Settings → Secrets and variables → Actions → Variables**. [GitHub Actions variables](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables#creating-configuration-variables-for-a-repository)

| Repository variable | Staged browser configuration |
| --- | --- |
| `COOKBOOK_NEON_BACKEND_URL` | Sets `neonBackendUrl` to the public Function URL. If unset, the `main` workflow uses its built-in production Function URL. |
| `COOKBOOK_CONTRIBUTOR_SCRIPT_URL` | Sets `previousAppsScript` in Neon builds so signed-out favourites keep their existing storage scope. The Drive rollback workflow uses this URL for the active Apps Script connection. |
| `COOKBOOK_PRIVACY_POLICY_URL` | Optionally sets `privacyPolicyUrl` to a published HTTPS policy. |

The workflow installs dependencies, runs the test suite, stamps the version and full Git commit, stages the browser file list in `_site`, then deploys that directory. The patch number advances from `v0.2.01` with each new Pages run. Reruns add an attempt suffix, such as `v0.2.01-r2`. Failed or cancelled runs can leave gaps. Staging adds cache keys to script and stylesheet URLs based on each staged file's contents. Reload an open tab to pick up a newer build. [Build scripts](../scripts/AGENTS.md)

To start a new major or minor series, set its `major.minor.01` version in `version.js` and the fallback badge in `index.html`. Set `COOKBOOK_VERSION_START_RUN` in the Pages workflow to the first run number for that series.

When Pages depends on a new schema or Function, roll out those changes first. After Pages deploys, compare the full commit in the live `version.js` with the release revision and smoke-test the affected features. [Neon rollout](neon.md#production-rollout) · [Live deployment checks](../AGENTS.md#live-deployment)

## Drive recovery

The preserved Apps Script deployment and rollback branch support recovery to Drive. Follow the rollback procedure to change the active storage, including any reconciliation of Neon writes. [Drive migration and rollback](neon.md#drive-migration-and-rollback) · [Apps Script fallback](apps-script.md)

The earlier managed Node and direct Google Drive setups have their own guide. [Managed Node and Drive](google-auth-drive.md) · [Direct browser-to-Drive](google-auth-drive.md#direct-browser-to-drive)

## Recipe and preference behavior

The details below describe behavior to preserve when changing the app. Signed-in contributors can find manual entry and AI-assisted import instructions in the in-app [Help](https://justusvh.github.io/LeCoookBoook/#/help).

### Browsing and shared settings

- Home shows recipe categories in section headings. The starting categories are Dinner, Breakfast, Starter, Dessert, Drink, Sauce, and Bread. Recipes without one appear under **Uncategorized**. Existing custom categories remain visible.
- Use the heart on a recipe card or the **Favourite** button on its page to save it. On Home, **Favourites** shows only your saved recipes and works with search and other filters. **Favourites first** puts them at the top of each category while keeping the rest visible. Favourites sync to your private cookbook account when signed in. Signed-out favourites stay in this browser.
- Category, Cuisine, and Meat allow multiple selections. Recipes match any selected value within a group and every active group. Time and Pot count apply one **Up to** limit each, and Rating applies one **At or above** threshold. Pot count options come from saved recipes. Each menu shows options that match the search and other filters, plus selected options so users can clear them.
- Selecting **Vegetarian** also selects **Vegan** initially. Either checkbox can then be changed independently. Cards and recipe details display the saved classification.
- Each card stripe uses its saved meat type, with separate colors for Vegetarian and Vegan. Cookbook administrators manage the palette and categories under **Settings → Cookbook**, below **Your preferences**. Saves check for conflicting remote changes before writing.

### Editor, import, and saves

- Pot count accepts any nonnegative whole number. The current import prompt uses `cuisine`. The importer also accepts older JSON with `origin`. Schema version 4 uses `duration_seconds` and keeps timing and Celsius temperatures in the written instructions. Unversioned and version 1–3 imports retain their minute timers.
- The import prompt uses source ingredients and explicit changes from the user. It asks for Celsius throughout and rounds oven settings to the nearest 10°C, with fan 20°C below conventional. It asks for ingredient aliases such as `chicken` for `Chicken thighs` so common names can highlight in instructions. Passive advance prep waits stay in the instructions and advance prep note. Step timers and recipe totals count the hands-on part of advance prep.
- Ingredient and step rows expand for editing, and each section can collapse. A collapsed step shows its timer when set. For a recipe without a total, the editor estimates cooking time by summing step timers and rounding up to whole minutes. Saved and manually entered totals stay fixed when timers change. Enter the elapsed time directly when steps overlap or include untimed work. Ingredient reordering supports dragging and the Up and Down keys on the focused handle. Prep notes and step instructions accept multiple lines. Removing a row asks for confirmation.
- Ingredient **Tags** let alternate names highlight in recipe and cooking instructions. The JSON `tags` field is an array of strings. The recipe view groups ingredient rows with matching section names in their original order. The prep checklist groups adjacent rows with the same section title. Steps follow the written order. Optional prep, cook, and finish labels describe each step and can repeat or alternate within a section.
- **Choose ingredients** shows section names and amounts to distinguish repeated ingredients. Links survive ingredient renames and reordering. A step can name a component in **Prepares (optional)** for later steps to select under **Prepared in earlier steps**. The recipe and cooking views show the source step. Shopping uses the original ingredient rows.
- **Requires advance prep** adds a clock badge to Home and shows the timing note on the recipe and the opening cooking screen. Record passive advance waits in this note and set the step timer to any hands-on prep. Cards, details, and the Time filter use cooking time. For older recipes, the app can separate a clear advance wait from the saved total when the remaining time fits the recorded cooking steps. Turning the toggle off clears the note.
- **Card emoji** uses the bundled picker and emoji data. **Use default** clears the custom emoji. **Spicy** adds a chilli to the card.
- New recipes start unrated. Home and the recipe detail show your saved rating when you have one. Otherwise, they show the average rounded to the nearest half star, followed by the rating count in parentheses when available. The Rating filter and **Highest rated** sort use the score shown on each card. Highest rated sorts within each category. Contributors and administrators can rate any shared recipe and change their score without increasing the count. Device-only ratings stay in the browser. Arrow keys, Home, and End also select a rating. Failed saves restore the previous score.
- **Save Recipe** and **Import recipe** open the submitted recipe while it saves in the background. Choose **Add another recipe** to start a fresh entry using the same method. Home shows pending drafts and drafts that need attention. **Edit draft** recovers submitted changes and photos after a failed save. If a form has newer edits, it stays open so those edits can be saved separately.
- For a recipe field or photo change, verify the editor or import, save and reload, signed-out recipe details, and cooking mode as applicable. In Neon, try a stale edit from a second tab and an interrupted save to check version conflicts and save confirmation. [Neon save and catalog behavior](neon.md#where-work-happens)

### Measurements, shopping, and cooking

- Recipe display and cooking prep use selected servings and units. **Recipe default** keeps recipe amounts as written. Metric and Imperial apply display conversions while preserving saved amounts and source spoon measures. Changing **Default units** resets per-recipe and shopping overrides and preserves serving counts and checked items.
- The shopping list recalculates and saves when selections or serving counts change. **Add to shopping list** uses the current recipe servings. The first click confirms **Added ✓**. Clicking again opens the list if the same recipe and servings are already included. A changed recipe or serving count updates the selection on the next click.
- The checklist combines compatible quantities and skips plain water. **Show relevant recipe** breaks down amounts by recipe. The shopping list follows the default units and uses metric for **Recipe default**. Its **Metric / Imperial** switch applies to checklist totals, source amounts, copy, and print, and preserves checked items. **Copy list** includes unchecked items and their quantities. Counts and text such as “to taste” keep their meaning. Recognized weights in package descriptions convert with the selected units. The shopping list is stored in this browser.
- The ingredient catalogue stores preferred measures and optional weight references. For example, a US cup of all-purpose flour displays approximately 120 g and a US cup of stock approximately 237 mL. Shopping totals made entirely from dry spoon amounts stay in tsp/tbsp below ¼ US cup (4 tbsp). Larger totals convert to weight when an ingredient has a reliable reference. An explicit weight contribution keeps a combined total in weight units where the amounts are compatible. Dry or unknown ingredients without a weight reference retain their volume measures. Ground pepper and whole peppercorns have separate identities. Imports preserve source spoon measures and prefer source metric amounts for larger quantities. [King Arthur Baking ingredient weight chart](https://www.kingarthurbaking.com/learn/ingredient-weight-chart)
- Hovering over or focusing an ingredient previews linked steps in the recipe view. Selecting an ingredient toggles persistent highlighting for those steps. Temperatures in instructions and prep notes display in Celsius under **Recipe default** and **Metric**, and in Fahrenheit under **Imperial**. Timing phrases are blue by default in recipe and cooking text, prep notes, and editor step summaries.
- Cooking mode's opening checklist includes only ingredients with prep notes. **Back** from that screen returns to the recipe. A step's ingredient panel repeats the notes for that step. Wide layouts center the step and anchor the timer and ingredient panels. The panels stack when space is limited.
- Selecting the timer starts or pauses it, and the minute and second buttons adjust it. At zero, the chime repeats until the user stops the alarm, changes steps, closes cooking mode, or adjusts the timer. **Screen awake** reports and toggles the browser's wake lock. **Finish** returns to the recipe and records cooking history on this device.

### Personal preferences and backgrounds

- **Your preferences** syncs color mode, background appearance, cooking text colors, permanent ingredients, default units, and default servings to your private cookbook account. The first preference edit while signed in also brings over the browser's preferences if the account has none yet. Signed-out preferences stay in this browser.
- Cooking text colors save separately for light and dark modes. **Reset** restores the colors for the current mode. Permanent ingredients start with Salt and Pepper and highlight across recipes. Users can add a suggested ingredient or enter their own.
- **Background** offers **Default**, **Christmas**, and **Easter**. Before a personal choice is saved, the app uses `appBackgroundFile` from `frontend/config.js`. The stored names, such as `default.png`, map to bundled WebP backgrounds and smaller previews. In direct Drive mode, a matching file in the shared Drive `backgrounds` folder takes precedence while connected. [Background files](../assets/backgrounds/AGENTS.md)
- Background visibility ranges from 0% to 100%, and saturation from 0% (grayscale) to 150%, with the original colors at 100%. Changes preview and save immediately. **Reset** restores the configured image with 100% visibility and theme-default saturation of 88% in light mode or 82% in dark mode. The settings apply to the page and cooking mode.
