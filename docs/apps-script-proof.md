# Apps Script proof on GitHub Pages

Google hosts Apps Script for Gmail users without a paid Workspace subscription or VM. Consumer Apps Script quotas and your existing Drive storage limit apply. When a script quota is exhausted, requests can fail until the quota resets. The proof uses one disposable JSON document. The full cookbook, Drive folder permissions, and current Google OAuth client stay active during this test. [Apps Script](https://workspace.google.com/products/apps-script/) · [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)

## Set up the proof

1. Sign in to the Google account that will own the proof. Create a new private folder in My Drive and upload [the proof fixture](../apps-script-proof/fixture/lecoookboook-apps-script-proof.json) directly inside. Keep the exact filename and the `proof` marker. Record the folder ID and the JSON file ID from their Drive URLs. Use disposable content and keep the folder private to the script owner, so testers can only access it through the proof.
2. At [Google Apps Script](https://script.google.com/), create a standalone project named `LeCoookBoook proof`. Copy [Code.gs](../apps-script-proof/Code.gs), [Auth.gs](../apps-script-proof/Auth.gs), and [ProofDrive.gs](../apps-script-proof/ProofDrive.gs) into three script files. In **Project Settings**, enable **Show appsscript.json manifest file in editor** and use [this manifest](../apps-script-proof/appsscript.json). Keep the script's default linked Cloud project. The manifest's Drive permission applies to the deployment owner. The visitor uses a separate identity-only OAuth client. [Apps Script manifest](https://developers.google.com/apps-script/manifest) · [Web app permissions](https://developers.google.com/apps-script/guides/web#permissions)
3. Use **Deploy → New deployment → Web app → Execute as Me → Who has access Anyone**. The access level must allow requests without relying on a Google cookie (`ANYONE_ANONYMOUS`). Authorize the requested Apps Script permissions as the script owner. Save the public `https://script.google.com/macros/s/…/exec` URL. An initial visit should show that the proof is waiting for its sign-in settings. The `/dev` URL is for script editors. If Google blocks owner authorization or the deployment option is unavailable, record the exact message. [Deploy a web app](https://developers.google.com/apps-script/guides/web#deploy_a_script_as_a_web_app) · [Web app access levels](https://developers.google.com/apps-script/manifest/web-app-api-executable)
4. Create a separate Google Cloud project for the proof's visitor identity client. In **Google Auth Platform**, select **External → Testing**. In **Data Access** use `openid`, `https://www.googleapis.com/auth/userinfo.email`, and `https://www.googleapis.com/auth/userinfo.profile` only. In **Clients → Create client → Web application**, register the exact Apps Script `/exec` URL under **Authorized redirect URIs**. Leave **Authorized JavaScript origins** empty. Keep the existing restricted Drive OAuth client in its current project. Testing may display Google's test notice. The separate production consent screen must still be checked before promising warning-free public login. [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) · [Testing and production app states](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
5. In **Apps Script → Project Settings → Script properties**, add the variables below. Keep the OAuth client secret and key here. The proof needs the deployer's Apps Script authorization and does not use a separately stored Drive refresh token.

   | Property | Value |
   | --- | --- |
   | `PROOF_SCRIPT_URL` | Exact public Apps Script `/exec` URL |
   | `PROOF_FRONTEND_URL` | Exact Pages preview, including its trailing slash. For the existing repo, use `https://justusvh.github.io/LeCoookBoook/apps-script-proof/`. |
   | `PROOF_GOOGLE_CLIENT_ID` | Visitor OAuth Web client ID |
   | `PROOF_GOOGLE_CLIENT_SECRET` | Visitor OAuth Web client secret |
   | `PROOF_AUTH_KEY` | Random 32-byte value encoded as unpadded base64url |
   | `PROOF_FOLDER_ID`, `PROOF_FILE_ID` | IDs for the separate proof folder and its uploaded JSON fixture |
   | `PROOF_ADMIN_EMAILS`, `PROOF_WRITER_EMAILS` | Optional comma-separated Gmail or Google Workspace sign-in addresses. Other verified visitors receive Reader access. |
   | `PROOF_ADMIN_SUBJECTS`, `PROOF_WRITER_SUBJECTS` | Optional comma-separated verified Google `sub` values for account-pinned allowlists |

   To generate the key on Windows, run this in a trusted PowerShell session and paste the output directly into the Script Property.

   ```powershell
   $proofKeyBytes = New-Object byte[] 32
   $proofRng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $proofRng.GetBytes($proofKeyBytes)
   $proofRng.Dispose()
   [Convert]::ToBase64String($proofKeyBytes).TrimEnd('=').Replace('+','-').Replace('/','_')
   ```

6. Publish only the configured preview. The Pages workflow on this branch reads the optional repository variable `APPS_SCRIPT_PROOF_URL` under **Settings → Secrets and variables → Actions → Variables**. Its value is the public `/exec` URL. After the branch is reviewed for deployment, the workflow on `main` can stage the `/apps-script-proof/` subpath with the same production cookbook settings. To stage manually, run `node scripts/stage-pages.cjs <new-output-dir> --apps-script-proof-url <public-exec-url>` and publish the resulting browser files to the configured Pages preview. Leave `googleAuthBackendUrl` empty in the production cookbook config. The Pages proof subpath contains its HTML, browser JS and public deployment URL. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Check the live result

1. Open the Pages preview in standalone iPad Safari with popup blocking and Prevent Cross-Site Tracking enabled. The page should say Apps Script responded before sign-in. This proves Safari can read the cookie-free Apps Script response, including Google's `ContentService` redirect. If it cannot, record the browser error and Apps Script deployment access setting. [ContentService redirects](https://developers.google.com/apps-script/guides/content#redirects)
2. Tap **Sign in with Google** with an ordinary Gmail account outside the allowlists and without direct access to the Drive folder. Confirm Google asks only for identity scopes. On the Apps Script result screen, tap **Return to the cookbook test**. Google sandboxes that page, so the return relies on a user tap. Verify the Reader can list the disposable document but gets no add/edit controls. Reload in the same Safari tab. Sign out, cancel another sign-in, and retry. [Apps Script HTML navigation restrictions](https://developers.google.com/apps-script/guides/html/restrictions)
3. Sign in as a Writer, add a sample recipe and edit it. Check the same record after reloading. Use another Writer to confirm the recipe is visible without edit access. Use an Admin to confirm they can edit it. Verify the fixture changed in Drive and the original cookbook folder did not change. The test only covers adding and editing title/note records. The full recipe catalog, nested folders, photos, and deletion are outside this proof.
4. Continue with the full Apps Script port only after the actual Safari and Google checks pass. Use the existing [Google authentication and rollout guide](google-auth-drive.md) for identity scope, branding, domain and production verification requirements. Archive the proof deployment and remove `APPS_SCRIPT_PROOF_URL` when the disposable test is finished.
