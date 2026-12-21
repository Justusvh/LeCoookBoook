# Connect the live cookbook with Apps Script

GitHub Pages hosts the app. A public read-only Apps Script endpoint reads recipes and photos from the private Drive cookbook folder. Saving a recipe or approving a previously submitted draft updates what visitors see on their next refresh. Recipe updates take effect independently of Pages deployments.

Google sign-in lets approved contributors create, edit, rate, and remove shared recipes. Contributors can send invitations through **Settings → Contributor access**. Invitations expire after seven days. Signing in with the invited Gmail or Google Workspace address accepts the invitation automatically. If you already signed in after being invited, reload the cookbook to get contributor access. For other addresses, open the private invitation link and sign in with the invited Google account. Administrators manage categories and cuisine colors, remove contributors, and review drafts from the former approval flow. A cookbook session lasts seven days in the same browser.

Signed-in readers and contributors can sync **Your preferences** across devices. The web app stores each account's preferences in the private contributions folder.

## Set up the Drive owner account

1. Use the existing cookbook folder in Drive. The account that deploys Apps Script needs permission to read and modify recipes and photos in that folder. Keep Drive access restricted to the accounts that manage it.
2. Keep the existing private **Cookbook contributions** folder outside the cookbook folder. A new cookbook can use an empty private folder. For a test deployment, use separate Drive folders and a Pages preview.
3. In [Google Apps Script](https://script.google.com/), create a standalone project and copy `Auth.gs`, `Code.gs`, `Drive.gs`, and `Members.gs` from [apps-script](../apps-script/). In **Project Settings**, enable the manifest editor and copy `appsscript.json`. Deploy a **Web app** that executes as the deploying owner with access set to **Anyone**. Authorize Drive access as the owner and copy the deployment URL ending in `/exec`. [Apps Script web apps](https://developers.google.com/apps-script/guides/web)
4. Create a Google OAuth Web application for contributor sign-in. Set its audience to **External**, request `openid`, `email`, and `profile`, and register the Apps Script `/exec` URL as the authorized redirect URI. Contributors grant access to their Google identity. The deployment owner authorizes Drive separately. [Google OAuth audience](https://support.google.com/cloud/answer/15549945)

## Set the project properties

Add these properties in **Apps Script → Project Settings → Script properties**. Generate a 32-byte base64url value for the auth key and store it securely.

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'
```

| Property | Value |
| --- | --- |
| `COOKBOOK_SCRIPT_URL` | The public Apps Script `/exec` URL. |
| `COOKBOOK_FRONTEND_URL` | The exact Pages homepage with its trailing slash, such as `https://justusvh.github.io/LeCoookBoook/`. |
| `COOKBOOK_GOOGLE_CLIENT_ID`, `COOKBOOK_GOOGLE_CLIENT_SECRET` | The contributor sign-in client ID and secret. |
| `COOKBOOK_AUTH_KEY` | The generated auth key. Reuse it for future versions so existing sessions remain valid. |
| `COOKBOOK_DRIVE_FOLDER_ID`, `COOKBOOK_DRAFTS_FOLDER_ID` | The IDs of the cookbook folder and the separate private drafts folder. |
| `COOKBOOK_ADMIN_EMAILS`, `COOKBOOK_ADMIN_SUBJECTS` | Comma-separated bootstrap administrator Google addresses or account IDs. |

## Deploy or upgrade

1. For an existing cookbook, update the contributor Apps Script project and select **Deploy → Manage deployments → Edit → New version → Deploy** on its active web app. Reusing the deployment preserves its URL, OAuth redirect, and saved cookbook sessions. [Manage Apps Script deployments](https://developers.google.com/apps-script/concepts/deployments)
2. Before deploying Pages, verify that an anonymous request to the Apps Script `/exec` URL with the `text/plain` JSON body `{"action":"publicCatalog"}` returns the cookbook. Verify that only shared recipes and their photos appear.
3. In GitHub **Settings → Secrets and variables → Actions**, set the repository variable `COOKBOOK_CONTRIBUTOR_SCRIPT_URL` to that `/exec` URL. Set the optional `COOKBOOK_PRIVACY_POLICY_URL` to the published policy for contributor accounts. [Google OAuth branding](https://developers.google.com/identity/verification/authentication-verification)
4. Merge the app changes to `main` or run **Deploy static content to Pages** in GitHub Actions. Open the Pages URL in a private browser window to verify anonymous browsing, photos, and cooking steps. On a test cookbook, sign in from Home with an invited Gmail or Google Workspace address and verify that the account gains contributor access and the pending invitation disappears. Use the private link to test an invitation for a Google account with an email address hosted elsewhere. Add a recipe, edit an existing recipe, and refresh the private window after each save. Use an administrator account to verify cookbook settings and contributor removal.
5. To verify preference sync, sign in from a browser with device preferences and change a preference. Sign in with the same account from a second browser and confirm the preferences load.

After the live deployment works, the legacy read-only exporter and its export key are no longer needed by Pages. Retire that deployment once older clients have refreshed.

Apps Script reuses a recent public catalog and updates it when a recipe changes. When the cache is cold or a save adds a new photo, the next reader loads the catalog from Drive. Edits made directly in Drive can take up to 15 minutes to appear. [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)
