# Le CoookBoook development guide

GitHub Pages serves the static frontend from `main`. The production Neon Function handles Google sign-in and reads and writes recipes in Postgres. Published photos load from Object Storage. The [README](../README.md) is the user guide, and the [repository map](../AGENTS.md#repository-map) points to code and folder guides.

## Local preview and tests

Run the local Neon preview from the repository root with Node.js 22 or newer and the staging environment files in place.

```sh
npm run preview
```

Run `node scripts/preview.mjs` to start the same launcher directly.

Open the [local cookbook](http://127.0.0.1:8000/), [week planner](http://127.0.0.1:8000/#/planning) or [shopping list](http://127.0.0.1:8000/#/shopping-list). The launcher builds a fresh Pages snapshot and serves the current backend. Recipe saves and preference changes use `cookbook-staging`. Stop with Ctrl+C, rerun the command, and reload the tab to pick up subsequent edits. [Neon staging](neon.md#stage-and-preview) · [Contributor sign-in](neon.md#contributor-sign-in)

Open **Help** to find the release version at the bottom of the dialog, such as `v0.2.01`. Hover for build details or select the published badge to open its commit.

A connected cookbook administrator can use **Settings → Developer → Dev: Refresh app** to reload the latest app page, scripts, styles, and loaded local assets on the current route. It preserves authorization and saved data. If a refresh fails, the current page shows an error and allows a retry.

### Regression tests

During iteration, edit tests alongside the code and leave them unrun. Reserve automated tests and manual checks for [finalisation or deployment](../AGENTS.md#when-to-test). For app changes, run the full suite from the repository root with Node.js 22 or newer.

```sh
npm ci
npm test
```

GitHub Actions runs the same commands. The suite includes the Neon store SQL tests, which use the pinned PGlite package and an embedded Postgres database. [Test coverage by area](../tests/AGENTS.md)

## Deploy to GitHub Pages

Set **Settings → Pages → Source** to **GitHub Actions** on the repository. The workflow **Deploy static content to Pages** publishes the live cookbook on pushes to `main` and can be dispatched manually from `main`. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Workflow](../.github/workflows/static.yml) · [Live cookbook](https://justusvh.github.io/LeCoookBoook/)

Configure the public build inputs under **Settings → Secrets and variables → Actions → Variables**. [GitHub Actions variables](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables#creating-configuration-variables-for-a-repository)

| Repository variable | Staged browser configuration |
| --- | --- |
| `COOKBOOK_NEON_BACKEND_URL` | Sets `neonBackendUrl` to the public Function URL. If unset, the `main` workflow uses its built-in production Function URL. |
| `COOKBOOK_CONTRIBUTOR_SCRIPT_URL` | Sets `legacyGuestFavouritesScope` so signed-out favourites keep their existing browser key. Use the same Apps Script URL as on previous releases. |
| `COOKBOOK_PRIVACY_POLICY_URL` | Optionally overrides the bundled [privacy policy](../privacy.html) with a published HTTPS URL. Keep the link in Google Auth Platform aligned with the homepage. |

The workflow installs dependencies, runs the test suite, stamps the version and full Git commit, stages the browser file list in `_site`, then deploys that directory. The patch number advances from `v0.2.01` with each new Pages run. Reruns add an attempt suffix, such as `v0.2.01-r2`. Failed or cancelled runs can leave gaps. Staging adds cache keys to script and stylesheet URLs based on each staged file's contents. Reload an open tab to pick up a newer build. [Build scripts](../scripts/AGENTS.md)

To start a new major or minor series, set its `major.minor.01` version in `version.js` and the fallback badge in `index.html`. Set `COOKBOOK_VERSION_START_RUN` in the Pages workflow to the first run number for that series.

When Pages depends on a new schema or Function, roll out those changes first. After Pages deploys, compare the full commit in the live `version.js` with the release revision and smoke-test the affected features. [Neon rollout](neon.md#production-rollout) · [Live deployment checks](../AGENTS.md#live-deployment)

## Drive recovery

The preserved Apps Script deployment and Drive worktree support recovery to Drive. Build recovery artifacts from the approved rollback revision and reconcile current Neon writes before enabling Drive writes. [Drive migration and rollback](neon.md#drive-migration-and-rollback) · [Apps Script fallback](apps-script.md)

The earlier managed Node and direct Google Drive setups have their own guide. [Managed Node and Drive](google-auth-drive.md) · [Direct browser-to-Drive](google-auth-drive.md#direct-browser-to-drive)

## Recipe and preference behavior

The details below describe behavior to preserve when changing the app. Signed-in contributors can find manual entry and AI-assisted import instructions in the in-app [Help](https://justusvh.github.io/LeCoookBoook/#/help).

### Browsing and filters

- **Recipes** opens by default and includes existing recipes and recipes approved by an admin. **Experimental** shows recipes awaiting approval. Each collection groups recipes into the fixed categories Main, Starter, Dessert, Sauce, Breakfast, Bread and Toppings, Drinks, and Uncategorized. Recipes saved as Dinner appear under **Main**. Searching for `main` or `dinner` finds both old and new main courses. Existing Bread and Drink recipes appear under **Bread and Toppings** and **Drinks**, respectively. Recipes with a missing or previously customized category appear under **Uncategorized**.
- Use the heart on a recipe card or the **Favourite** button on its page to save it to **Favourites** from either collection. Search and filters work in all three recipe tabs. Favourites sync to your private cookbook account when signed in. Signed-out favourites stay in this browser.
- **Planner** opens the week planner directly and stays highlighted on the shopping list. The main tabs sit at the bottom on phones and in the header on larger screens. St Lucia keeps its own collections and planner.
- Category, Cuisine, and Meat allow multiple selections. Recipes match any selected value within a group and every active group. Time and Pot count apply one **Up to** limit each, and Rating applies one **At or above** threshold. Pot count options come from saved recipes. Each menu shows options that match the search and other filters, plus selected options so users can clear them.
- Selecting **Vegetarian** also selects **Vegan** initially. Either checkbox can then be changed independently. Cards and recipe details display the saved classification.
- The recipe editor and Meat filter use the same fixed list of meat types. Each card stripe uses the fixed color for its saved meat type, with separate colors for Vegetarian and Vegan.

### Editor, import, and saves

- Pot count accepts any nonnegative whole number. The prompt uses `cuisine` and the importer also accepts older JSON with `origin`. Schema versions 4 and 5 use `duration_seconds`. Unversioned and version 1–3 imports retain their minute timers.
- Keep the copied import prompt under 8,000 characters, including up to 1,000 characters of cuisine names. It uses source ingredients and explicit changes from the user. Source tsp and tbsp take priority even when a metric equivalent is available. It asks for Celsius throughout and rounds oven settings to the nearest 10°C, with fan 20°C below conventional. Ingredient aliases such as `chicken` for `Chicken thighs` highlight common names in instructions. Keep times and temperatures in the written instructions.
- **Recipe time** is a reviewed estimate in whole minutes. Include ingredient checklist prep, hands-on work done ahead, and elapsed time spent prepping, cooking, and resting in the cooking session. Select **Recalculate** beside the field to fill it from the current step timers, rounded up to whole minutes. The calculation counts scheduled overlap once and leaves out advanced prep waits. Edit the result to include untimed work. The estimate must cover the longest countdown. Cards, details, Time filter, and sort use the saved recipe time. Legacy totals remain available for review.
- Ingredient and step rows expand for editing, and each section can collapse. A collapsed step shows its timer when set. Ingredient reordering supports dragging and the Up and Down keys on the focused handle. Prep notes and step instructions accept multiple lines. Removing a row asks for confirmation.
- Ingredient **Tags** let alternate names highlight in recipe and cooking instructions. The JSON `tags` field is an array of strings. The recipe view groups ingredient rows with matching section names in their original order. The prep checklist groups adjacent rows with the same section title. Optional prep, cook, and finish labels describe each step and can repeat or alternate within a section.
- **Choose ingredients** shows section names and amounts to distinguish repeated ingredients. Links survive ingredient renames and reordering. A step can name a component in **Prepares (optional)** for later steps to select under **Prepared in earlier steps**. The recipe and cooking views show the source step. Shopping uses the original ingredient rows.
- **Requires advanced prep** adds the **Advanced prep** badge to recipe cards and shows the lead time on the recipe and the opening cooking screen. Use **Advanced prep wait** for passive marinating or overnight chilling and enter hands-on setup as a separate step. For example, a 24-hour marinade followed by 2 hours of prep and cooking shows **2 hr** and an **Advanced prep** note for the marinade.
- Schema version 5 uses stable step IDs. Steps default to following the preceding step, or specify their prerequisites with `after`. Using a prepared component also requires its producer to finish. A hands-on step can name an earlier hands-off countdown in `meanwhile` and specify the minimum remaining time for setup, work, and switching back. Put time-sensitive return and doneness checks immediately after their countdown in the written order. Keep that order usable for someone following the steps one at a time.
- **Card emoji** uses the bundled picker and emoji data. **Use default** clears the custom emoji. **Spicy** adds a chilli to the card.
- New recipes start unrated. Recipe cards and the recipe detail show your saved rating when you have one. Otherwise, they show the average rounded to the nearest half star, followed by the rating count in parentheses when available. The Rating filter and **Highest rated** sort use the score shown on each card. Highest rated sorts within each category. Contributors and administrators can rate any shared recipe and change their score without increasing the count. Device-only ratings stay in the browser. Arrow keys, Home, and End also select a rating. Failed saves restore the previous score.
- **Save Recipe** and **Import recipe** open the submitted recipe while it saves in the background. Choose **Add another recipe** to start a fresh entry using the same method. The recipe browser shows pending drafts and drafts that need attention. **Edit draft** recovers submitted changes and photos after a failed save. If a form has newer edits, it stays open so those edits can be saved separately.
- Manual and AI-imported recipes start as **Experimental** when added. On a shared recipe page, administrators can choose **Approve recipe** to move it to **Recipes** or **Mark experimental** to send it back. Ordinary edits preserve the recipe's approval status.
- When finalising or deploying recipe field or photo changes, verify the editor or import, save and reload, signed-out recipe details, and cooking mode as applicable. In Neon staging, try a stale edit from a second tab and an interrupted save to check version conflicts and save confirmation. [Neon save and catalog behavior](neon.md#where-work-happens)

### Planning

- Recipe searches match ingredient names and tags as well as recipe details. Planner ingredient suggestions and searches use ingredient names and tags, including nested tags. Add an ingredient with **Add** or Enter. Toggle 👍 to 👎 to exclude it. Each positive term must match. Prefix a term with `!` to exclude it from the ingredients, or use quotes for a phrase.
- **Max time** is an optional, inclusive limit in whole minutes. It uses the same saved recipe time as the dashboard and excludes recipes with unknown times when set. Both the generator and individual day pickers use the limit.
- Saved Dinner filters open as Main. Filters default to Main and persist across new, reopened and copied plans. Signed-in filters sync independently per account and collection. Guest filters stay in the tab. New plans start today and use seven days or the most recently saved plan length (1–90 days). The planner draws without replacement until matches run out. Filters affect only open slots. **Clear all** removes the scheduled recipes while preserving dates, length and filters. The plan stores a start date, ordered recipe IDs and gaps. Missing recipes can be replaced.
- Signed-in readers and contributors use the private `/api/plans` endpoint. Saves and deletions check the version for each plan. Confirming **Delete** in the picker removes the plan and its checklist together. Family and St Lucia plans stay separate. Signed-out plans and shopping checks stay in this browser. Unfinished guest plans use session storage. Recipe links keep a history entry for the planner and restore its scroll position on return. The checklist uses current recipes and servings and counts repeat meals.
- The private `/api/planning` endpoint versions the planner filters, active draft, main shopping list and each plan’s checklist independently. The planner resumes the current plan or checklist. The draft keeps the named plan’s original version until **Save** succeeds. Pending writes are stored by backend, account and collection and retried after reconnect or sign-in. A stale write prompts the user to keep their changes or use the account version.
- The picker compares local dates and includes both ends of each plan. **Show days needed** uses the original schedule positions, skips unavailable recipes and shows each date once per ingredient. The toggle applies to copies and printouts.
- **Add to calendar** exports all-day events on demand. The browser matches events by collection, plan ID and date so a retry can update an existing event. Each event links to the recipe in its original collection. [Google Calendar setup](neon.md#week-planner-and-google-calendar)

### Measurements, shopping, and cooking

- Recipe display and cooking prep use selected servings and units. **Recipe default** keeps recipe amounts as written. Metric and Imperial apply display conversions while preserving saved amounts and source spoon measures. Changing **Default units** resets per-recipe and shopping overrides and preserves serving counts and checked items.
- The shopping list recalculates and saves when selections or serving counts change. **Add to shopping list** uses the current recipe servings. The first click confirms **Added ✓**. Clicking again opens the list if the same recipe and servings are already included. A changed recipe or serving count updates the selection on the next click.
- The checklist combines compatible quantities and skips plain water. **Show relevant recipe** breaks down amounts by recipe. The shopping list follows the default units and uses metric for **Recipe default**. Its **Metric / Imperial** switch applies to checklist totals, source amounts, copy, and print, and preserves checked items. **Copy list** includes unchecked items and their quantities. Counts and text such as “to taste” keep their meaning. Recognized weights in package descriptions convert with the selected units. Signed-in checklists save to the account. Each list remembers its own units, checked quantities and visibility options. Plan lists also remember their sort order.
- The ingredient catalogue stores preferred measures and optional weight references. For example, a US cup of all-purpose flour displays approximately 120 g and a US cup of stock approximately 237 mL. Shopping totals made entirely from dry spoon amounts stay in tsp/tbsp below ¼ US cup (4 tbsp). Larger totals convert to weight when an ingredient has a reliable reference. An explicit weight contribution keeps a combined total in weight units where the amounts are compatible. Dry or unknown ingredients without a weight reference retain their volume measures. Ground pepper and whole peppercorns have separate identities. Imports preserve source spoon measures and prefer source metric amounts for larger quantities. [King Arthur Baking ingredient weight chart](https://www.kingarthurbaking.com/learn/ingredient-weight-chart)
- Hovering over or focusing an ingredient previews linked steps in the recipe view. Selecting an ingredient toggles persistent highlighting for those steps. Temperatures in instructions and prep notes display in Celsius under **Recipe default** and **Metric**, and in Fahrenheit under **Imperial**. Timing phrases are blue by default in recipe and cooking text, prep notes, and editor step summaries.
- A cooking session owns the ticker, alarm, wake lock and a collection of dish snapshots. Address steps and timers by dish key and local step index. Keep recipe scheduling inside each dish. The session timeline orders active timers, and the available time for Meanwhile work is bounded by the next check across dishes. A running hands-on or unclassified timer in another dish suppresses the offer.
- The regular shopping list can start a meal with its selected recipe IDs and servings. **+ Add dish** searches the current collection. Multi-dish sessions open **Shared ingredients**. Totals use shopping conversions with plain water included. Sources retain each original ingredient index, amount and prep note. Prep checks belong to each dish. Changing portions clears that dish’s checks after confirmation. Shopping checks and stored serving preferences stay unchanged.
- Only the current tab stores the unfinished meal, separately for the family and St Lucia collections. Restore timers from their start time and remaining seconds. Explicit exit clears the saved meal. Finishing or removing one dish preserves all other timers. Each dish records history and ratings against its own recipe.
- Cooking mode's opening checklist includes only ingredients with prep notes. **Back** from that screen returns to the recipe. A step's ingredient panel repeats the notes for that step. Wide layouts center the step and anchor the timer and ingredient panels. The panels stack when space is limited.
- **Look ahead** previews the remaining instructions in written order without changing cooking progress. **Back** retraces previews and **Resume** above the instructions returns directly to the active task. Right and Down activate the forward action or confirm a prompt. Left and Up go back or cancel. Holding an arrow never confirms a prompt.
- Selecting the timer starts or pauses it, and the minute and second buttons adjust it. Space toggles the current step’s timer when the instructions or page have focus. Focused controls retain their usual Space behavior. **Start timer & work ahead** starts the wait and opens one ready task. Its own timer starts separately. With the wait already running, **Meanwhile** offers the same task while enough time remains. Recheck the window and prerequisites at the moment of selection. **Do later** restores the written order before a side countdown starts. Older recipes and invalid schedules follow their written sequence and retain running and paused timers across step changes.
- **Start early** can split the checklist for a scheduled recipe without advanced prep. The first hands-off wait must be at least 15 minutes long, follow at most two untimed setup steps and have an immediate untimed return. Only simple, interruptible prep notes on ingredients linked later are eligible. Anything linked or mentioned through the return stays up front. Reserve five minutes per saved item plus two minutes to switch back. The cook checks off required prep first. Saved prep takes priority over other offers and returns after the check if the window closes.
- A finished timer stays visible until handled. One alert covers both timers and **Silence** keeps their status and the current step. The cook confirms completion, handles an immediate untimed check, then resumes unfinished work. **Screen awake** reports and toggles the browser's wake lock. The last page reuses the recipe’s rating controls. **I cooked this** increments the browser’s count once per cooking session. Existing history entries count as one each. **Return to recipe** exits with or without recording.

### Personal preferences and backgrounds

- **Your preferences** syncs color mode, background appearance, cooking text colors, permanent ingredients, default units, and default servings to your private cookbook account. The first preference edit while signed in also brings over the browser's preferences if the account has none yet. Signed-out preferences stay in this browser.
- Cooking text colors save separately for light and dark modes. **Reset** restores the colors for the current mode. Permanent ingredients start with Salt and Pepper and highlight across recipes. Users can add a suggested ingredient or enter their own.
- **Background** offers **Default**, **Christmas**, and **Easter**. Before a personal choice is saved, the app uses `appBackgroundFile` from `frontend/config.js`. The stored names, such as `default.png`, map to bundled WebP backgrounds and smaller previews. [Background files](../assets/backgrounds/AGENTS.md)
- Background visibility ranges from 0% to 100%, and saturation from 0% (grayscale) to 150%, with the original colors at 100%. Changes preview and save immediately. **Reset** restores the configured image with 100% visibility and theme-default saturation of 88% in light mode or 82% in dark mode. The settings apply to the page and cooking mode.
