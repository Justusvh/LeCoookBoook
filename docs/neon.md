# Neon cookbook preview

The Neon Git worktree can preview a separate backend while the live GitHub Pages app reads Apps Script. The preview uses a Neon Free branch with Postgres, one Function, and a public-read bucket for published photos.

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

Sign-in verifies the Google identity, restores the current role through an indexed lookup, and lets the browser load account details separately. Confirm sign-in, session restoration, contributor restrictions, and recipe saving in the staging browser before changing the Pages build. The Pages workflow accepts the `COOKBOOK_NEON_BACKEND_URL` variable for a future cutover.

## Production and rollback

The main Pages workflow serves the production Neon Function. Keep the Drive deployment and its rollback branch available. The Pages build retains the previous Apps Script origin only as the local storage key for existing signed-out favourites.

Before a Drive cutover, prepare images with `neon/import-public.mjs --prepare-photos --photo-cache <local-file>`. Pause Drive mutations with `COOKBOOK_CUTOVER_READ_ONLY=true` on a deployment that includes the write guard. The public catalog and images remain available. Run `exportCookbookForNeon` from the Apps Script editor as Drive owner, then pass the private archive to `neon/import-public.mjs --owner-export <private-file> --photo-cache <local-file>`. Check the published source version before enabling Neon writes. Keep the owner archive in private storage. The import requires empty pending approval drafts and preserves preferences even when the owner’s current roster no longer contains those accounts. Users sign in again on Neon.

After the switch, leave Drive writes paused so an old browser tab cannot save to the former backend. If rolling back before Neon accepts new writes, revert the release to the Drive workflow and resume Drive writes once that workflow is serving visitors. If Neon has accepted writes, export and reconcile those changes before making Drive writable again.

## Where work happens

- The browser renders its cached catalog immediately and checks one server revision. If it changed, the browser requests only missing or changed recipe records in a batch. A complete current manifest removes deleted published copies while preserving local drafts.
- Postgres checks one catalog row on an unchanged visit. Saves update individual recipe rows, their content version and the catalog revision in one transaction. Batch reads use the requested revision so visitors never apply a mixture of two published versions.
- The Function validates contributor writes. It converts new uploads to a 768 × 576 WebP for the recipe page and a 384 × 288 WebP for cards. It prepares the two sizes during import or upload. Linked third-party images remain links.
- Published images use versioned URLs and long browser cache lifetimes. Browsing loads them directly from Object Storage, without an API call or database wake-up per photo.
