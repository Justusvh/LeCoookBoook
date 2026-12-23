# Neon cookbook

GitHub Pages serves the production frontend from `main`. Neon runs the cookbook Function, stores recipes, settings, and accounts in Postgres, and serves published photos from a public-read bucket. For the backend file map, see [neon/AGENTS.md](../neon/AGENTS.md). Use a separate Neon branch for development and acceptance testing.

## Stage and preview

From the repository root, install the project's dependencies with `npm ci` on Node.js 22 or newer. Authenticate the Neon CLI with a profile that has access to the cookbook project. Set `COOKBOOK_NEON_PROJECT` and `COOKBOOK_NEON_BRANCH` to the staging project and branch IDs. The deploy uses [neon.ts](../neon.ts) to provision the Function and photo bucket. Pull that branch's connection variables into the ignored `.env.neon-staging` for the schema command. [Neon CLI setup](https://neon.com/docs/cli/install) · [Neon environment files](https://neon.com/docs/cli/env#neon-env-pull)

```sh
neon --profile cookbook-staging deploy --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH" --no-env-pull
neon --profile cookbook-staging env pull --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH" --file .env.neon-staging
node --env-file=.env.neon-staging neon/migrate.mjs
neon --profile cookbook-staging functions get cookbook --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH"
```

The schema starts with an empty cookbook on a fresh database. Use an existing staging dataset, or enable sign-in and add test recipes. The [Drive importer](#drive-migration-and-rollback) requires the deployed cookbook to be serving Apps Script and was used during the cutover.

Set `COOKBOOK_NEON_URL` to the staging Function URL printed above. Stage the browser files and open [the local preview](http://127.0.0.1:8000/). The staging script copies the browser allowlist into a new directory.

```sh
preview_root=$(mktemp -d)
node scripts/stage-pages.cjs "$preview_root/site" --neon-backend-url "$COOKBOOK_NEON_URL"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$preview_root/site"
```

## Contributor sign-in

The default preview is read-only. To exercise writes, configure a Google web application OAuth client for staging. Add the staging Function's `/auth/callback` URL as an authorized redirect URI. In a separate ignored file such as `.env.neon-auth`, set `COOKBOOK_GOOGLE_CLIENT_ID`, `COOKBOOK_GOOGLE_CLIENT_SECRET`, and `COOKBOOK_READ_ONLY=false`. Set `COOKBOOK_FRONTEND_URL` to the exact preview homepage, such as `http://127.0.0.1:8000/`. For initial administration, set `COOKBOOK_ADMIN_SUBJECTS` to verified Google account IDs or `COOKBOOK_ADMIN_EMAILS` to Google-authoritative addresses. Use comma-separated values for multiple accounts. Re-run the staging deploy command with `--env .env.neon-auth` and the same project and branch. Keep OAuth secrets in the Function environment. Visitors can browse without an account.

Sign-in verifies the Google identity and restores the current role through an indexed lookup. The private session response can also include preferences, editable recipe IDs, and personal ratings. Public catalog loading runs independently. Check sign-in, role changes, preference sync, and recipe saving in staging before releasing the Function.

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

Keep the Drive deployment and rollback branch available. In a Neon build, `previousAppsScript` in the staged browser config identifies the previous local storage scope for signed-out favourites.

The [Drive importer](../neon/import-public.mjs) discovers its source from `appsScriptUrl` in the production Pages config. That field is populated while Pages serves Drive. While Neon serves production, the importer exits without a source. The public import copies recipes, published photos, aggregate ratings, and public settings. Use `--dry-run` to inspect counts without writing. Repeated public imports skip existing recipe IDs unless `--replace` is set. The importer checks that the source revision stays consistent before publishing rows.

For an authorized Drive-to-Neon cutover, prepare images with `neon/import-public.mjs --prepare-photos --photo-cache <local-file>`. Pause Drive recipe and account changes with `COOKBOOK_CUTOVER_READ_ONLY=true` on an Apps Script deployment that includes the write guard. The public catalog and image endpoints remain available. Add [export-private.gs](../neon/export-private.gs) temporarily in the Apps Script editor and run `exportCookbookForNeon` as the private contributions folder owner. Pass the private archive to `neon/import-public.mjs --owner-export <private-file> --photo-cache <local-file>` with the target Neon branch's environment. Keep the archive private. Resolve pending approval drafts before importing. The owner import preserves recorded ownership, individual ratings, and preferences, including preferences for accounts outside the current contributor roster. Check the published source version before enabling Neon writes. Users sign in again on Neon.

Leave Drive edits paused after switching to Neon so old browser tabs cannot keep saving there. For an authorized rollback, follow the [Apps Script rollout guide](apps-script.md#switch-pages-back-to-drive) and serve Pages from a release whose workflow selects Drive. Reconcile all writes made since the original cutover before resuming Drive edits.

## Where work happens

- The browser renders its cached catalog immediately. A new tab can reuse a complete catalog that another tab checked within the last minute. Reload the page to check for external changes. A signed-in session response can confirm the cached public catalog with no separate public request.
- A first visit can receive the manifest and recipes in one response. A warm refresh requests changes since its saved revision. One response can carry new or edited recipes, rating-only patches, deleted IDs, and new settings. Revisions outside the delta limits fall back to the manifest and missing-recipe batches. Both paths preserve local drafts.
- An unchanged check reads one Postgres catalog row. Recipe edits and deletes compare with the editor's saved content version. Ratings update the public recipe version so cards refresh while the editor's content version stays valid.
- Writes update recipe rows, public revision, and save receipts in one transaction. If a browser loses a response, the save ID lets it confirm or retry the same change. A photo save checks the receipt before repeating image processing and storage uploads.
- The Function validates contributor writes. It converts new uploads to a 768 × 576 WebP for the recipe page and a 384 × 288 WebP for cards. It prepares the two sizes during import or upload. Linked third-party images remain links.
- Published images use versioned URLs and long browser cache lifetimes. Browsing loads them directly from Object Storage, without an API call or database wake-up per photo.
