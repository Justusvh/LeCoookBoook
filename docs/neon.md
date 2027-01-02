# Neon cookbook

GitHub Pages serves the production frontend from `main`. Neon runs the cookbook Function, stores recipes, settings, and accounts in Postgres, and serves published photos from a public-read bucket. For the backend file map, see [neon/AGENTS.md](../neon/AGENTS.md). Use a separate Neon branch for development and acceptance testing.

## Stage and preview

From the repository root, install the project's dependencies with `npm ci` on Node.js 22 or newer. For a fresh staging setup, authenticate the Neon CLI with a profile that has access to the cookbook project. Set `COOKBOOK_NEON_PROJECT` to the project ID and `COOKBOOK_NEON_BRANCH` to the `cookbook-staging` branch ID. The deploy uses [neon.ts](../neon.ts) to provision the Function and photo bucket. Pull the branch's connection variables into the ignored `.env.local` for the schema command and the preview. [Neon CLI setup](https://neon.com/docs/cli/install) · [Neon environment files](https://neon.com/docs/cli/env#neon-env-pull)

```sh
neon --profile cookbook-staging deploy --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH" --no-env-pull
neon --profile cookbook-staging env pull --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH" --file .env.local
node --env-file=.env.local neon/migrate.mjs
neon --profile cookbook-staging functions get cookbook --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH"
```

The schema starts with an empty cookbook on a fresh database. Use an existing staging dataset, or enable sign-in and add test recipes. The [Drive importer](#drive-migration-and-rollback) requires the deployed cookbook to be serving Apps Script and was used during the cutover.

With `.env.local` in place, start the current Pages build and local Function, then open [the local preview](http://127.0.0.1:8000/). The launcher uses a temporary directory for the staged browser files.

```sh
npm run preview
```

## Contributor sign-in

To enable sign-in and writes, configure a Google web application OAuth client for staging. Register the staging Function's `/auth/callback` URL as an authorized redirect URI. In the ignored `.env.neon-auth`, set `COOKBOOK_GOOGLE_CLIENT_ID`, `COOKBOOK_GOOGLE_CLIENT_SECRET`, `COOKBOOK_READ_ONLY=false`, and `COOKBOOK_FRONTEND_URL=http://127.0.0.1:8000/`. Keep staging's `COOKBOOK_ADMIN_SUBJECTS` and `COOKBOOK_ADMIN_EMAILS` aligned with production. Use comma-separated verified Google account IDs or Google-authoritative addresses. Apply the auth configuration on the staging Function so its OAuth callback can return to the local preview. The launcher reads the same staging auth file. Visitors can browse without an account.

Sign-in verifies the Google identity and restores the current role through an indexed lookup. The private session response can also include preferences, editable recipe IDs, and personal ratings. Public catalog loading runs independently. Check sign-in, role changes, preference sync, and recipe saving in staging before releasing the Function.

The admin-only contributor API keeps the latest verified Google sign-in for each account so access can be granted after logout. Settings shows aggregate counts only. **Browsers** counts distinct browser IDs visiting the main cookbook, **Signed-in accounts** counts distinct Google accounts, and **Authors** counts recipe authors. These groups can overlap. The app can still request the contributor directory to obtain the account count when an older visitor response omits it.

## Week planner and Google Calendar

Apply the schema and release the Function before Pages. The private `/api/planning` route uses `cookbook_planning_state` for planner filters, the latest draft and shopping lists. Check that a reader can resume a draft, check off ingredients and reopen the same list in another session. Confirm that starting a plan preserves filters and that deleting a disposable plan via `DELETE /api/plans` removes its checklist. Verify that a different account and the other collection each have separate lists.

Use the Google Cloud project for the cookbook’s web OAuth client. [Enable the Google Calendar API](https://developers.google.com/workspace/calendar/api/quickstart/js) and add the cookbook origin to the client’s authorized JavaScript origins. Use `https://justusvh.github.io` in production and `http://127.0.0.1:8000` for the local staging preview. Keep the existing sign-in redirect URI. Include [`https://www.googleapis.com/auth/calendar.app.created`](https://developers.google.com/workspace/calendar/api/auth) in the app’s OAuth data access settings.

If sign-in works but **Add to calendar** shows “Access blocked” and says the app has not completed Google verification, check [Google Auth Platform → Audience](https://console.cloud.google.com/auth/audience) in that project. In **Testing**, basic sign-in is exempt from the test-user list, but Calendar export requires it. Under **Test users → Add users**, enter the Google address used to sign in to the cookbook and save. Cookbook roles do not grant Google test access. For public access, complete **Branding** and publish the OAuth app from **Audience**. [Google’s audience rules](https://support.google.com/cloud/answer/15549945)

The authenticated `/api/plan-calendar` route returns the public OAuth client ID, the signed-in subject and that account’s secondary calendar ID. The browser requests Calendar access only during export, checks the Google subject and sends event data directly to Google. Neon stores the calendar ID in `cookbook_plan_calendars` so other devices can reuse it. Calendar access tokens stay in memory in the browser.

## Free plan usage in Settings

Cookbook admins can see the connected Postgres branch’s storage in **Settings → Administration → Neon usage**. For monthly project estimates of compute and network transfer, set `COOKBOOK_NEON_USAGE_PROJECT_ID` and `COOKBOOK_NEON_USAGE_API_KEY` in the Function environment. Use a project-scoped Neon API key and keep it in the server-side environment file passed to `neon deploy --env`. For the local launcher, use the ignored `.env.neon-preview` for these usage settings. The settings panel links to the Neon Console for project-wide storage and Object Storage. [Free plan usage metrics](https://neon.com/docs/introduction/usage-calculations#tracking-usage-on-the-free-plan) · [Object Storage usage](https://neon.com/docs/storage/overview#limits)

## Production rollout

Use the existing production Neon project, branch, Function URL, and server-side environment. If the schema changed, apply `neon/migrate.mjs` with `node --env-file` pointing at the production database environment file before updating the Function. Deploy the Function from the intended release revision with the existing production writable configuration. Verify the Function before landing frontend changes that use it.

Pages uses the `COOKBOOK_NEON_BACKEND_URL` repository variable when set and otherwise uses the production URL recorded in the [Pages workflow](../.github/workflows/static.yml). After the Pages run succeeds, check the deployed browser configuration and compare the full commit in `version.js` with the release revision. See the [repository release instructions](../AGENTS.md#live-deployment).

## Verify the live Neon cookbook

Run the following checks in Bash with `curl` and `jq`. Set `COOKBOOK_NEON_URL` to the `neonBackendUrl` in the deployed configuration. The requests read the public catalog without signing in. [Deployed configuration](https://justusvh.github.io/LeCoookBoook/frontend/config.js)

```sh
curl -fsS "$COOKBOOK_NEON_URL/health"
manifest=$(curl -fsS "$COOKBOOK_NEON_URL/api/catalog/manifest?includeRecipes=1&changes=1")
revision=$(jq -er '.revision' <<< "$manifest")
jq '{revision, recipes: (.entries | length), included: ((.recipes // []) | length)}' <<< "$manifest"
curl -fsS "$COOKBOOK_NEON_URL/api/catalog/changes?since=$revision"
```

The final request should return `unchanged: true` if the catalog stays at the same revision. If a delta returns `reset: true`, request a fresh manifest. When the manifest omits recipe bodies, send `{"revision":"…","ids":["…"]}` to `POST /api/catalog/batch` with the revision and up to 250 IDs from the manifest. Use `Content-Type: text/plain` or `application/json`. A `409 catalogChanged` response means the client must check the manifest again. For a photo check, use a recipe's `coverThumbnail` or `image_paths` URL directly.

## Drive migration and rollback

Keep the Drive deployment and rollback branch available. On `main`, Pages serves the Neon frontend. Its `legacyGuestFavouritesScope` retains the Apps Script URL solely as the existing browser storage key component for signed-out favourites.

The historical [Drive importer](../neon/import-public.mjs) requires an active Drive Pages release. It discovers its source from `appsScriptUrl` in the production Pages config and exits when Neon serves production. The public import copies recipes, published photos, aggregate ratings, and public settings. Use `--dry-run` to inspect counts without writing. Repeated public imports skip existing recipe IDs unless `--replace` is set. The importer checks that the source revision stays consistent before publishing rows.

For an authorized Drive-to-Neon cutover, prepare images with `neon/import-public.mjs --prepare-photos --photo-cache <local-file>`. Pause Drive recipe and account changes with `COOKBOOK_CUTOVER_READ_ONLY=true` on an Apps Script deployment that includes the write guard. The public catalog and image endpoints remain available. Add [export-private.gs](../neon/export-private.gs) temporarily in the Apps Script editor and run `exportCookbookForNeon` as the private contributions folder owner. Pass the private archive to `neon/import-public.mjs --owner-export <private-file> --photo-cache <local-file>` with the target Neon branch's environment. Keep the archive private. Resolve pending approval drafts before importing. The owner import preserves recorded ownership, individual ratings, and preferences, including preferences for accounts outside the current contributor roster. Check the published source version before enabling Neon writes. Users sign in again on Neon.

Leave Drive edits paused after switching to Neon so old browser tabs cannot keep saving there. For an authorized rollback, serve Pages from the approved Drive recovery revision. Reconcile all writes made since the original cutover before resuming Drive edits. [Apps Script rollout guide](apps-script.md#switch-pages-back-to-drive)

## Where work happens

- St Lucia checks `GET /api/guest/st-lucia?since=<revision>` while the guest tab is visible. The revision covers guest-visible IDs and their display versions, so tagging, untagging, ratings and visibility changes can invalidate it. An unchanged response has no recipe bodies. The admin API returns both enabled recipe IDs and currently visible IDs. Release this Function before the corresponding Pages controls.
- A signed-in **I cooked this** action stores one row per recipe and Google account, including the first mark time. Repeating the request leaves that row unchanged. Browser repeat counts remain local.
- The browser renders its cached catalog immediately. A new tab can reuse a complete catalog that another tab checked within the last minute. Reload the page to check for external changes. A signed-in session response can confirm the cached public catalog with no separate public request.
- A first visit can receive the manifest and recipes in one response. A warm refresh requests changes since its saved revision. One response can carry new or edited recipes, rating-only patches, deleted IDs, and new settings. Revisions outside the delta limits fall back to the manifest and missing-recipe batches. Both paths preserve local drafts.
- An unchanged check reads one Postgres catalog row. Recipe edits and deletes compare with the editor's saved content version. Ratings update the public recipe version so cards refresh while the editor's content version stays valid.
- Writes update recipe rows, public revision, and save receipts in one transaction. If a browser loses a response, the save ID lets it confirm or retry the same change. A photo save checks the receipt before repeating image processing and storage uploads.
- The Function sets `experimental` to true for new recipes. Only admins can change the status of an existing recipe. Recipes without the field appear in Recipes. This uses the existing recipe JSON column and requires the updated Function before the tabs go live.
- The Function validates contributor writes. It prepares a 768 × 576 WebP and a cropped 384 × 288 WebP during import or upload. Recipe cards and the recipe page use the cropped cover when available. Linked third-party images remain links.
- Published images use versioned URLs and long browser cache lifetimes. Browsing loads them directly from Object Storage, without an API call or database wake-up per photo.
