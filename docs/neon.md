# Neon cookbook

GitHub Pages serves the production frontend from `main`. The Neon backend uses Postgres for recipes, settings, and signed-in accounts, one Function for the API, and a public-read bucket for published photos. Use a separate Neon branch for development and acceptance testing.

## Stage and preview

Install the project's dependencies with `npm ci`. Authenticate the [Neon CLI](https://neon.com/docs/cli/install) with a profile scoped to the cookbook project. Set `COOKBOOK_NEON_PROJECT` and `COOKBOOK_NEON_BRANCH` to the intended project ID and staging branch ID before running these commands. On the first deploy, the CLI provisions the photo bucket and writes the server-side connection variables to the ignored `.env.local` file.

```sh
neon --profile cookbook-staging deploy --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH"
node --env-file=.env.local neon/migrate.mjs
node --env-file=.env.local neon/import-public.mjs
neon --profile cookbook-staging functions get cookbook --project-id "$COOKBOOK_NEON_PROJECT" --branch "$COOKBOOK_NEON_BRANCH"
```

The importer reads the live public catalog and its approved photo endpoints once to populate staging. It verifies the source revision again before publishing the rows. A repeated import skips recipe IDs already present. Use `--dry-run` to inspect source counts without writing anything. Use `--replace` only when intentionally refreshing the copies of source recipes in staging. It does not remove other recipe IDs. The public snapshot contains aggregate ratings and public settings. A production migration needs a separate owner-authorized export of private account data, recipe ownership, individual ratings, and any unpublished drafts.

Set `COOKBOOK_NEON_URL` to the Function URL printed above. Stage browser files to a fresh directory, then open the local preview at `http://127.0.0.1:8000/`. Keep `.env.local` and credentials out of the browser output.

```sh
node scripts/stage-pages.cjs _site --neon-backend-url "$COOKBOOK_NEON_URL"
python3 -m http.server 8000 --bind 127.0.0.1 --directory _site
```

## Contributor sign-in

The default preview is read-only. To exercise writes, configure a Google web application OAuth client for the preview. Add the Function's `/auth/callback` URL as an authorized redirect URI. In a separate ignored file such as `.env.neon-auth`, set `COOKBOOK_GOOGLE_CLIENT_ID`, `COOKBOOK_GOOGLE_CLIENT_SECRET`, `COOKBOOK_FRONTEND_URL`, and `COOKBOOK_READ_ONLY=false`. Set `COOKBOOK_ADMIN_SUBJECTS` to the verified administrator account IDs, or `COOKBOOK_ADMIN_EMAILS` to the Google-authoritative addresses used for initial administration. Deploy the same staging branch using `neon deploy --env .env.neon-auth`. Secrets live in the Function environment. Visitors can browse without an account.

Sign-in verifies the Google identity and restores the current role through an indexed lookup. The private session response can also include preferences, editable recipe IDs, and personal ratings. Public catalog loading runs independently. Check sign-in, role changes, preference sync, and recipe saving in staging before releasing the Function.

## Production rollout

Use the existing production Neon project, branch, Function URL, and server-side environment. If the schema changed, apply `node --env-file=<production-database-env> neon/migrate.mjs` with the production database credentials before updating the Function. Deploy the Function from the intended release revision with the existing production branch and environment. Verify the Function before landing frontend changes that use it. The Pages workflow uses `COOKBOOK_NEON_BACKEND_URL` when it is set.

## Verify the live Neon cookbook

Read `neonBackendUrl` from the [deployed configuration](https://justusvh.github.io/LeCoookBoook/frontend/config.js), then set `COOKBOOK_NEON_URL` to that origin. These requests check the public catalog without signing in or changing any recipes.

```sh
curl -fsS "$COOKBOOK_NEON_URL/health"
manifest=$(curl -fsS "$COOKBOOK_NEON_URL/api/catalog/manifest?includeRecipes=1&changes=1")
revision=$(jq -er '.revision' <<< "$manifest")
jq '{revision, recipes: (.entries | length), included: ((.recipes // []) | length)}' <<< "$manifest"
curl -fsS "$COOKBOOK_NEON_URL/api/catalog/changes?since=$revision"
```

The final request should return `unchanged: true` if the catalog did not change between checks. If a delta returns `reset: true`, get a current manifest. When the manifest omits recipe bodies, send `{"revision":"…","ids":["…"]}` to `POST /api/catalog/batch` with the revision and up to 250 IDs from the manifest. A `409 catalogChanged` response means the client must check the manifest again. For a photo check, use a recipe's `coverThumbnail` or `image_paths` URL directly. [Live build metadata](https://justusvh.github.io/LeCoookBoook/version.js)

## Drive migration and rollback

Keep the Drive deployment and rollback branch available. Pages retains the previous Apps Script origin as the local storage key for existing signed-out favourites.

Before a Drive cutover, prepare images with `neon/import-public.mjs --prepare-photos --photo-cache <local-file>`. Pause Drive mutations with `COOKBOOK_CUTOVER_READ_ONLY=true` on a deployment that includes the write guard. The public catalog and images remain available. Run `exportCookbookForNeon` from the Apps Script editor as Drive owner, then pass the private archive to `neon/import-public.mjs --owner-export <private-file> --photo-cache <local-file>`. Check the published source version before enabling Neon writes. Keep the owner archive in private storage. The import requires empty pending approval drafts and preserves preferences even when the owner’s current roster no longer contains those accounts. Users sign in again on Neon.

After the switch, leave Drive writes paused so an old browser tab cannot save to the former backend. If rolling back before Neon accepts new writes, revert the release to the Drive workflow and resume Drive writes once that workflow is serving visitors. If Neon has accepted writes, export and reconcile those changes before making Drive writable again.

## Where work happens

- The browser renders its cached catalog immediately. A new tab can reuse a complete catalog that another tab checked within the last minute. Reload the page to check for external changes. A signed-in session response can confirm the cached public catalog with no separate public request.
- A first visit can receive the manifest and recipes in one response. A warm refresh requests changes since its saved revision. One response can carry new or edited recipes, rating-only patches, deleted IDs, and new settings. Revisions outside the delta limits fall back to the manifest and missing-recipe batches. Both paths preserve local drafts.
- An unchanged check reads one Postgres catalog row. Recipe edits and deletes compare with the editor's saved content version. Ratings update the public recipe version so cards refresh while the editor's content version stays valid.
- Writes update recipe rows, public revision, and save receipts in one transaction. If a browser loses a response, the save ID lets it confirm or retry the same change. A photo save checks the receipt before repeating image processing and storage uploads.
- The Function validates contributor writes. It converts new uploads to a 768 × 576 WebP for the recipe page and a 384 × 288 WebP for cards. It prepares the two sizes during import or upload. Linked third-party images remain links.
- Published images use versioned URLs and long browser cache lifetimes. Browsing loads them directly from Object Storage, without an API call or database wake-up per photo.
