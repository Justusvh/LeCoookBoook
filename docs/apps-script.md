# Drive fallback with Apps Script

See the [Neon guide](neon.md) for the production cookbook. This guide applies to the preserved Apps Script deployment and an authorized rollback to Drive.

GitHub Pages hosts the app. Apps Script serves public recipes and photos from the private Drive cookbook folder. Saving a recipe or approving a previously submitted draft updates what visitors see on their next refresh. Recipe updates take effect independently of Pages deployments.

Google sign-in lets approved contributors add recipes, edit or remove recipes they created, and rate any shared recipe. Admins can edit or remove any recipe and see its recorded creator’s email on the recipe page. Google returns users to the cookbook automatically, and the cookbook restores the page where they started. A cookbook session lasts seven days in the same browser.

New recipes record the creator’s Google account ID. For older recipes, the cookbook checks the recorded creator email against the signed-in account and verifies it through Google or the linked approval record. Recipes with unverified ownership are editable by admins.

Only administrators can open **Settings → Contributors**. The section shows full email addresses for contributors and signed-in readers. Under **Signed-in readers**, the list shows the most recent sign-in for each account with an active session. Choose **Add as contributor**, then ask the reader to reload the cookbook to start adding recipes and editing their own. Administrators can also remove existing contributors from this section.

Administrators can manage shared categories and the recipe card colors for each meat type, including Vegetarian and Vegan, in **Cookbook**, below **Your preferences** in Settings. They can also review drafts from the former approval flow.

**Settings → Unique visitors** shows administrators the estimated total since tracking began. The app records a random ID saved in each browser, including for signed-out visitors. The count can increase when someone uses another browser or clears their site data. The visit record contains the random ID alone, and the admin panel receives only the total.

The visit records live in `visitor-analytics` in the private contributions folder. Pages releases and Apps Script versions reuse that data as long as the deployment points at the same `COOKBOOK_DRAFTS_FOLDER_ID`. Preserve this subfolder when moving cookbook data. The web app creates it on the first successful visit registration.

Signed-in readers and contributors can sync **Your preferences** across devices. The web app stores each account's preferences in the private contributions folder.

## Audit published recipes without the UI

Read the Apps Script catalog directly over HTTP when checking the Drive fallback. During Neon production, set `COOKBOOK_APPS_SCRIPT_URL` to the preserved deployment's `/exec` URL. When Pages is serving Apps Script, the command can read `appsScriptUrl` from the [deployed Pages configuration](https://justusvh.github.io/LeCoookBoook/frontend/config.js).

Run this in Bash with `curl` and `jq`. The output is the public catalog's `data` object.

```bash
(
  set -euo pipefail
  cookbook_url=${COOKBOOK_APPS_SCRIPT_URL:-}
  if [[ -z "$cookbook_url" ]]; then
    config=$(curl --fail --silent --show-error --location \
      'https://justusvh.github.io/LeCoookBoook/frontend/config.js')
    cookbook_url=$(sed -nE 's/^[[:space:]]*appsScriptUrl:[[:space:]]*"([^"]+)".*/\1/p' <<< "$config")
  fi
  if [[ "$cookbook_url" != https://script.google.com/macros/s/*/exec ]]; then
    echo 'Set COOKBOOK_APPS_SCRIPT_URL to the preserved Apps Script /exec URL.' >&2
    exit 1
  fi
  curl --fail --silent --show-error --location \
    --header 'Content-Type: text/plain' \
    --data-binary '{"action":"publicCatalog"}' "$cookbook_url" |
    jq -e 'if .ok == true and (.data.recipes | type == "array") and
      (.data.settings | type == "object") and (.data.assets | type == "array")
      then .data else error(.message // "Invalid public catalog response") end'
)
```

`--data-binary` sends the anonymous POST. `--location` follows the Apps Script response redirect. The response contains published recipes, settings, and photo metadata. Reading drafts and editing recipes require an authorized cookbook session. Raw Drive files require separate Drive access.

Apps Script keeps a compressed copy of the published catalog in the private contributions folder. If the short-lived cache is empty, the app reads the last published copy from that folder. Each publication writes to a staging file before switching which copy visitors read. Uploads for different recipes can proceed together, and their final catalog updates take turns so each update includes the recipes already published.

Use the cookbook to add, edit, or remove recipes. Changes made directly in Drive appear after the owner [publishes a fresh catalog](#seed-or-republish-the-catalog) from the Apps Script editor.

On refresh, the browser displays its saved public recipes and checks the catalog version before downloading a new copy. Photos missing from the browser cache load after that check. If Apps Script evicts a photo lookup, the web app reads its generated index in the private contributions folder and checks the linked recipe and photo in Drive.

For measurement audits, compare each stored quantity with its Metric and Imperial rendering using `RecipeUnits.formatRecipeQuantity(quantity, system, 1, ingredient)`. Use the headless Node setup in the [unit tests](../tests/recipe-units.test.cjs) so the formatter has the ingredient catalogue available. Compare quantities in prep notes and steps with the ingredient list. Dry or unknown ingredients can retain cups in both modes when the catalogue has no weight reference.

## Set up the Drive owner account

1. Use the existing cookbook folder in Drive. The account that deploys Apps Script needs permission to read and modify recipes and photos in that folder. That account must own the recipe files in My Drive for the cookbook to move them to Trash. Check ownership of files imported or created outside the cookbook. Keep Drive access restricted to the accounts that manage it. [Google Drive trash requirements](https://developers.google.com/apps-script/reference/drive/file#setTrashed(Boolean))
2. Keep the existing private **Cookbook contributions** folder outside the cookbook folder. A new cookbook can use an empty private folder. For a test deployment, use separate Drive folders and a Pages preview.
3. In [Google Apps Script](https://script.google.com/), create a standalone project and copy `Auth.gs`, `Code.gs`, `Drive.gs`, and `Members.gs` from [apps-script](../apps-script/). In **Project Settings**, enable the manifest editor and copy `appsscript.json`. Deploy a **Web app** that executes as the deploying owner with access set to **Anyone**. Authorize Drive access as the owner and copy the deployment URL ending in `/exec`. [Apps Script web apps](https://developers.google.com/apps-script/guides/web)
4. Create a Google OAuth Web application for contributor sign-in. Set its audience to **External** and request `openid`, `email`, and `profile`. In **Google Auth Platform → Clients**, add the exact HTTPS cookbook homepage, including its trailing slash, under **Authorized redirect URIs**. Use that same URL for `COOKBOOK_FRONTEND_URL`. Contributors grant access to their Google identity. The deployment owner authorizes Drive separately. [Google OAuth audience](https://support.google.com/cloud/answer/15549945) · [Google OAuth redirect URI requirements](https://developers.google.com/identity/protocols/oauth2/web-server#creatingcred)

## Set the project properties

Add these properties in **Apps Script → Project Settings → Script properties**. Generate a 32-byte base64url value for the auth key and store it securely.

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'
```

| Property | Value |
| --- | --- |
| `COOKBOOK_FRONTEND_URL` | The exact HTTPS Pages homepage registered as a Google OAuth redirect URI, such as `https://justusvh.github.io/LeCoookBoook/`. Include the trailing slash. |
| `COOKBOOK_GOOGLE_CLIENT_ID`, `COOKBOOK_GOOGLE_CLIENT_SECRET` | The contributor sign-in client ID and secret. |
| `COOKBOOK_AUTH_KEY` | The generated auth key. Reuse it for future versions so existing sessions remain valid. |
| `COOKBOOK_DRIVE_FOLDER_ID`, `COOKBOOK_DRAFTS_FOLDER_ID` | The IDs of the cookbook folder and the separate private drafts folder. |
| `COOKBOOK_ADMIN_EMAILS`, `COOKBOOK_ADMIN_SUBJECTS` | Comma-separated bootstrap administrator Google addresses or account IDs. |

## Deploy or upgrade

Find the active endpoint by reading `appsScriptUrl` in the configuration script loaded by the deployed Pages homepage. Builds from this layout load `frontend/config.js`, and the Pages workflow can set the value through `COOKBOOK_CONTRIBUTOR_SCRIPT_URL`.

Use the commit that matches the active Apps Script version as the deployed revision. From the repository root, compare it with the release commit using the [release preparation script](../scripts/prepare-apps-script-release.cjs). Omit `RELEASE_COMMIT` to use `HEAD`.

```sh
node scripts/prepare-apps-script-release.cjs DEPLOYED_COMMIT RELEASE_COMMIT
```

If the runtime matches, skip the Apps Script rollout. When it changes, the script prints a temporary directory containing the release's combined `Code.gs` and `appsscript.json`, with copies from the deployed commit in `baseline/`. Check the editor's source and manifest against the baseline and reconcile differences before applying the release. For a project with a single script file, use the combined `Code.gs`. If the project uses separate files, apply the changed files from the release commit. When the release changes the manifest, apply those changes to the deployment's manifest.

1. Before updating an existing deployment, register its `COOKBOOK_FRONTEND_URL` under **Authorized redirect URIs** on the existing Google OAuth client. Confirm that the registered URI matches the script property exactly, including its trailing slash.
2. Save the updated contributor Apps Script source and manifest. For the first release with a saved catalog, [seed the catalog](#seed-or-republish-the-catalog) before publishing. Then select **Deploy → Manage deployments → Edit → New version → Deploy** on the active web app. Include the release commit in the version description, and reuse the active `/exec` URL, credentials, and auth key. [Manage Apps Script deployments](https://developers.google.com/apps-script/concepts/deployments)
3. Before deploying Pages, verify the release's Apps Script `/exec` URL using the [public catalog request](#audit-published-recipes-without-the-ui). Verify that only shared recipes and their photos appear.
4. In GitHub **Settings → Secrets and variables → Actions**, set the repository variable `COOKBOOK_CONTRIBUTOR_SCRIPT_URL` to that `/exec` URL. Set the optional `COOKBOOK_PRIVACY_POLICY_URL` to the published policy for contributor accounts. [Google OAuth branding](https://developers.google.com/identity/verification/authentication-verification)
5. Release Pages promptly after the script checks pass. Merge the app changes to `main` or run **Deploy static content to Pages** in GitHub Actions. Reload any cookbook tabs opened before the Pages release before starting sign-in.
6. Open the Pages URL in a private browser window to verify anonymous browsing, photos, and cooking steps. On a test cookbook, try sign-in from Home, a recipe, and Settings. Each time, verify that the original page reopens in the same tab. Reload and verify the session is still active. In a separate signed-out window, decline Google sign-in and verify that the cookbook reopens the original page and explains that sign-in was cancelled.
7. On a test cookbook, sign in with a reader account. Refresh the administrator’s **Signed-in readers** list, locate that account by its full email address, and choose **Add as contributor**. Verify that the reader can add and edit their own recipes after reloading. Refresh the private window after each recipe save. Check that only administrators can view the list, grant access, or remove contributors. Use an administrator account to save shared categories and a recipe card color from the **Cookbook** section below **Your preferences**. Reload the private window to verify the updated category and card color appear for signed-out visitors.
8. Use two contributor accounts on a test cookbook. Have one add a disposable recipe, reload it, and edit it. Check that the other account can read and rate the recipe and that the edit route and API reject an attempt to edit or delete it. Sign in as a cookbook administrator using a different account from the Apps Script deployer. Verify that this administrator sees **Created by**, can edit the recipe, and leaves the original contributor’s access intact. Check that the creator email is absent from contributor and public responses. Delete the disposable recipe as this administrator, then reload the signed-in and signed-out views and confirm the recipe is gone from both.
9. To verify preference sync, sign in from a browser with device preferences and change a preference. Sign in with the same account from a second browser and confirm the preferences load.
10. On a test cookbook, note the count in **Settings → Unique visitors**. Open the cookbook signed out in a fresh browser profile and refresh the admin panel to verify the count increases by one. Reload the signed-out browser and refresh the panel again to verify the count stays the same. Update the Apps Script version with the same test Drive folders and verify the total is still available.

After the live deployment works, the legacy read-only exporter and its export key are no longer needed by Pages. Retire that deployment once older clients have refreshed.

## Seed or republish the catalog

Run `refreshPublishedCatalog` in the Apps Script editor as the account that deploys the cookbook. Check **Executions** for a successful run. This reads the cookbook's public recipes and writes a compressed catalog in the private contributions folder. At the first rollout, verify the live catalog promptly after deployment. If the old release saved recipes between the seed and deployment, run the function again.

Run the same function to publish any edits made directly in Drive or to repair the catalog. If an app upload publishes while the scan is running, rerun the function so it starts from the latest publication. In-app recipe saves publish as part of the save.
