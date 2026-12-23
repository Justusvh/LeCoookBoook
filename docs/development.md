# Le CoookBoook development guide

For cooking with the app or sharing a recipe, start with the [cookbook README](../README.md). Follow the repository's [agent and release instructions](../AGENTS.md) when working on the project.

## Local preview and tests

Le CoookBoook is a static frontend. From the repository root, serve it over HTTP. For example, with Python 3 installed, run:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local cookbook](http://localhost:8000) or [the local shopping list](http://localhost:8000/#/shopping-list). Browser OAuth requires an HTTP(S) origin. To use the preview in a VS Code tab, open the URL in its integrated browser or Simple Browser.

Run the regression tests with Node.js 22 or newer:

```sh
npm ci
node --test
```

Drive tests use fake services. GitHub Actions also runs the tests on pushes and pull requests.

The bottom-left badge shows the release version, such as `v0.2.01`. Hover for build details or select the published badge to open its commit.

A connected cookbook administrator can use **Settings → Developer → Dev: Refresh app** to reload the latest app page, scripts, styles, and loaded local assets on the current route. It preserves authorization and saved data. If a refresh fails, the current page shows an error and allows a retry.

## Deploy to GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions** on the repository. The [Pages workflow](../.github/workflows/static.yml) deploys pushes to `main` to `https://<your-github-username>.github.io/<your-repo-name>/`. The [live cookbook](https://justusvh.github.io/LeCoookBoook/) is hosted on GitHub Pages.

The workflow runs the Node.js tests, stamps the release version and build metadata, and stages the browser files with `node scripts/stage-pages.cjs _site`. The deployment counter starts at `v0.2.01`, and each new Pages run advances the patch number. A rerun adds its attempt, such as `v0.2.01-r2`. Failed or cancelled runs can leave gaps in the sequence. Each run and rerun also uses its own cache key for local scripts and styles. Reload an open tab to pick up a newer build.

To start a new major or minor series, set its `major.minor.01` version in `version.js` and the fallback badge in `index.html`. Set `COOKBOOK_VERSION_START_RUN` in the Pages workflow to the first run number for that series.

For changes that also affect the active storage connection, follow its rollout guide before releasing Pages. The repository instructions cover [live deployment verification](../AGENTS.md#live-deployment).

## Connect recipe storage

### Public cookbook with Apps Script

The public site reads recipes and photos from a private Drive folder through Apps Script. Anyone can browse, shop, and cook. Contributors sign in with Google to add recipes, edit or remove their own recipes, and rate any shared recipe. Successful saves appear for visitors on their next refresh. Administrators can edit all recipes and see their recorded creators. They also manage contributor access, shared categories, and meat type colors. See the [Apps Script setup and rollout guide](apps-script.md).

### Server-managed Google sign-in and Drive

With `PUBLIC_COOKBOOK=true`, the managed Node backend serves recipes and photos to signed-out visitors while the source Drive folder stays private. Approved writers and admins can sign in and use **Add Recipe** to save to the shared cookbook. Writers can edit their own recipes. Admins can edit all recipes and see the recorded creator’s email on each recipe page.

Configure separate visitor and storage Google projects, deploy and test the backend in staging, then set `googleAuthBackendUrl` in [frontend/config.js](../frontend/config.js) for cutover. The rollout covers the isolated preview build, Linux service configuration, HTTPS checks, and iPad Safari acceptance. [Google sign-in and Drive setup](google-auth-drive.md) · [Staging and production rollout](google-auth-drive.md#staging-and-production-rollout)

### Direct Google Drive setup

The app offers **Connect Drive** when neither Apps Script nor the managed Node backend is configured. To set up direct Drive access:

1. In **Google Cloud Console → APIs & Services → Credentials**, open your OAuth 2.0 **Web application** client. Add `https://<your-github-username>.github.io` to **Authorized JavaScript origins** and `https://<your-github-username>.github.io/<your-repo-name>/` to **Authorized redirect URIs**. Add `http://localhost:8000` as an allowed origin for local sign-in testing. The normal flow uses a popup. The redirect fallback requires the app to be opened at the exact configured redirect URL.
2. In Google Auth Platform, add the Google accounts that will connect as test users if the OAuth audience is **External → Testing**. Publish the app to allow sign-in beyond the test users.
3. In **APIs & Services → Library**, enable **Google Drive API**. Declare the full Drive scope in Google Auth Platform's **Data Access** page. The shared-folder workflow needs access to a folder and files created outside the app.
4. Set `googleOAuthClientId`, `googleDriveFolderId`, and `googleOAuthRedirectUri` in [frontend/config.js](../frontend/config.js). Grant edit access on the shared Drive folder to each account that will save recipes. OAuth consent and Drive folder permissions are separate.

A connected save stores recipe JSON and photos under `recipes/<category-folder>/<recipe-folder>/`. If the recipe author or cookbook owner changes the category or title, the existing folder moves or changes name and keeps the recipe ID, photos, and author. Loading also supports older flat layouts. A save marked **on this device** stays in the browser. Connect, open the recipe, and save again to share it.

The app identifies the cookbook owner from the configured folder. Organizational ownership on Google Shared Drives uses regular recipe author permissions. Drive still applies its file permissions to saves and deletions. [Google Drive ownership](https://developers.google.com/workspace/drive/api/guides/about-files#ownership)

The browser reuses the access token until it expires, usually after about an hour. **Connect Drive** or **Reconnect Drive** requests a new one. Automatic renewal requires a backend that stores a refresh token. [Google OAuth for web apps](https://developers.google.com/identity/oauth2/web/guides/choose-authorization-model)

With an **External → Testing** audience, Drive consent expires after seven days. Publishing removes the testing limit. The full Drive scope can still trigger an unverified-app warning until Google verifies it. [Google Auth Platform audience settings](https://support.google.com/cloud/answer/15549945)

## Recipe and preference behavior

The in-app [Help](https://justusvh.github.io/LeCoookBoook/#/help) covers manual entry and AI-assisted import. The details below describe behavior to preserve when changing the app.

### Browsing and shared settings

- Home shows recipe categories in section headings. The starting categories are Dinner, Breakfast, Starter, Dessert, Drink, Sauce, and Bread. Recipes without one appear under **Uncategorized**. Existing custom categories remain visible.
- Use the heart on a recipe card or the **Favourite** button on its page to save it. On Home, **Favourites** shows only your saved recipes and works with search and other filters. **Favourites first** puts them at the top of each category while keeping the rest visible. Favourites sync privately for accounts signed in through Apps Script or the managed backend. Signed-out and direct Drive sessions save favourites in this browser.
- Category, Cuisine, and Meat allow multiple selections. Recipes match any selected value within a group and every active group. Time and Pot count apply one **Up to** limit each, and Rating applies one **At or above** threshold. Pot count options come from saved recipes. Each menu shows options that match the search and other filters, plus selected options so users can clear them.
- Selecting **Vegetarian** also selects **Vegan** initially. Either checkbox can then be changed independently. Cards and recipe details display the saved classification.
- Each card stripe uses its saved meat type, with separate colors for Vegetarian and Vegan. Cookbook administrators and direct Drive folder owners manage the palette and categories under **Settings → Cookbook**, below **Your preferences**. The settings file is `cookbook-settings.json`. Connected saves check for conflicting remote changes before writing.

### Editor, import, and saves

- Pot count accepts any nonnegative whole number. The current import prompt uses `cuisine`. The importer also accepts older JSON with `origin`. Schema version 4 uses `duration_seconds` and keeps timing and Celsius temperatures in the written instructions. Unversioned and version 1–3 imports retain their minute timers.
- The import prompt uses source ingredients and explicit changes from the user. It asks for Celsius throughout and rounds oven settings to the nearest 10°C, with fan 20°C below conventional. It asks for ingredient aliases such as `chicken` for `Chicken thighs` so common names can highlight in instructions. Passive advance prep waits stay in the instructions and advance prep note. Step timers and recipe totals count the hands-on part of advance prep.
- Ingredient and step rows expand for editing, and each section can collapse. A collapsed step shows its timer when set. For a recipe without a total, the editor estimates cooking time by summing step timers and rounding up to whole minutes. Saved and manually entered totals stay fixed when timers change. Enter the elapsed time directly when steps overlap or include untimed work. Ingredient reordering supports dragging and the Up and Down keys on the focused handle. Prep notes and step instructions accept multiple lines. Removing a row asks for confirmation.
- Ingredient **Tags** let alternate names highlight in recipe and cooking instructions. The JSON `tags` field is an array of strings. The recipe view groups ingredient rows with matching section names in their original order. The prep checklist groups adjacent rows with the same section title. Steps follow the written order. Optional prep, cook, and finish labels describe each step and can repeat or alternate within a section.
- **Choose ingredients** shows section names and amounts to distinguish repeated ingredients. Links survive ingredient renames and reordering. A step can name a component in **Prepares (optional)** for later steps to select under **Prepared in earlier steps**. The recipe and cooking views show the source step. Shopping uses the original ingredient rows.
- **Requires advance prep** adds a clock badge to Home and shows the timing note on the recipe and the opening cooking screen. Record passive advance waits in this note and set the step timer to any hands-on prep. Cards, details, and the Time filter use cooking time. For older recipes, the app can separate a clear advance wait from the saved total when the remaining time fits the recorded cooking steps. Turning the toggle off clears the note.
- **Card emoji** uses the bundled picker and emoji data. **Use default** clears the custom emoji. **Spicy** adds a chilli to the card.
- New recipes start unrated. Home and the recipe detail show your saved rating when you have one. Otherwise, they show the average rounded to the nearest half star, followed by the rating count in parentheses when available. The Rating filter and **Highest rated** sort use the score shown on each card. Highest rated sorts within each category. Each account can change its own score without increasing the count. Apps Script contributors can rate any shared recipe. Managed backend admins can rate all shared recipes and writers can rate their own. Direct Drive ratings require a connected Google account and Drive edit access. Device-only ratings stay in the browser. Arrow keys, Home, and End also select a rating. Failed saves restore the previous score.
- **Save Recipe** and **Import recipe** open the submitted recipe while it saves in the background. Choose **Add another recipe** to start a fresh entry using the same method. Home shows pending drafts and drafts that need attention. **Edit draft** recovers submitted changes and photos after a failed save. If a form has newer edits, it stays open so those edits can be saved separately.

### Measurements, shopping, and cooking

- Recipe display and cooking prep use selected servings and units. **Recipe default** keeps recipe amounts as written. Metric and Imperial apply display conversions while preserving saved amounts and source spoon measures. Changing **Default units** resets per-recipe and shopping overrides and preserves serving counts and checked items.
- The shopping list recalculates and saves when selections or serving counts change. **Add to shopping list** uses the current recipe servings. The first click confirms **Added ✓**. Clicking again opens the list if the same recipe and servings are already included. A changed recipe or serving count updates the selection on the next click.
- The checklist combines compatible quantities and includes quantities when copied or printed. **Show relevant recipe** breaks down amounts by recipe. The shopping list follows the default units and uses metric for **Recipe default**. Its **Metric / Imperial** switch applies to checklist totals, source amounts, copy, and print, and preserves checked items. Counts and text such as “to taste” keep their meaning. Recognized weights in package descriptions convert with the selected units. The shopping list is stored in this browser.
- The ingredient catalogue stores preferred measures and optional weight references. For example, a US cup of all-purpose flour displays approximately 120 g and a US cup of stock approximately 237 mL. Shopping totals made entirely from dry spoon amounts stay in tsp/tbsp below ¼ US cup (4 tbsp). Larger totals convert to weight when an ingredient has a reliable reference. An explicit weight contribution keeps a combined total in weight units where the amounts are compatible. Dry or unknown ingredients without a weight reference retain their volume measures. Ground pepper and whole peppercorns have separate identities. Imports preserve source spoon measures and prefer source metric amounts for larger quantities. [King Arthur Baking ingredient weight chart](https://www.kingarthurbaking.com/learn/ingredient-weight-chart)
- Hovering over or focusing an ingredient previews linked steps in the recipe view. Selecting an ingredient toggles persistent highlighting for those steps. Temperatures in instructions and prep notes display in Celsius under **Recipe default** and **Metric**, and in Fahrenheit under **Imperial**. Timing phrases are blue by default in recipe and cooking text, prep notes, and editor step summaries.
- Cooking mode's opening checklist includes only ingredients with prep notes. **Back** from that screen returns to the recipe. A step's ingredient panel repeats the notes for that step. Wide layouts center the step and anchor the timer and ingredient panels. The panels stack when space is limited.
- Selecting the timer starts or pauses it, and the minute and second buttons adjust it. At zero, the chime repeats until the user stops the alarm, changes steps, closes cooking mode, or adjusts the timer. **Screen awake** reports and toggles the browser's wake lock. **Finish** returns to the recipe and records cooking history on this device.

### Personal preferences and backgrounds

- **Your preferences** syncs color mode, background appearance, cooking text colors, permanent ingredients, default units, and default servings for Google accounts signed in through Apps Script or the managed backend. The first preference edit while signed in also brings over the browser's preferences if the account has none yet. Signed-out and direct Drive sessions keep preferences in this browser.
- Cooking text colors save separately for light and dark modes. **Reset** restores the colors for the current mode. Permanent ingredients start with Salt and Pepper and highlight across recipes. Users can add a suggested ingredient or enter their own.
- **Background** offers **Default**, **Christmas**, and **Easter**. Before a personal choice is saved, the app uses `appBackgroundFile` from [frontend/config.js](../frontend/config.js), currently `default.png`. Built-in images are in [assets/backgrounds](../assets/backgrounds/). In direct Drive mode, a matching filename in the shared Drive `backgrounds` folder takes precedence while connected.
- Background visibility ranges from 0% to 100%, and saturation from 0% (grayscale) to 150%, with the original colors at 100%. Changes preview and save immediately. **Reset** restores the configured image with 100% visibility and theme-default saturation of 88% in light mode or 82% in dark mode. The settings apply to the page and cooking mode.
