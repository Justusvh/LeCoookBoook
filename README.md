# Le CoookBoook

Static recipe app with optional Google Drive sync.

Run the regression tests with `node --test` on Node.js 22 or newer. The Drive tests use a fake service and never access a Google account. GitHub Actions also runs the tests on pushes and pull requests.

Pantry changes save automatically and are restored when you reopen the same site in the same browser profile. The pantry is personal and stays separate from the shared Google Drive collection. Empty items stay in the pantry for easy restocking, and the trash icon removes an item from the list. Use **+** beside a recipe ingredient to add the amount you bought to your pantry. Leave the amount blank to mark it on hand. Missing or short amounts are advisory and never hide recipes.

After cooking, review the ingredients used from your pantry. Change the suggested amounts or mark an ingredient out of stock if you finished it. The pantry changes only if you choose to apply the review. You can also finish the recipe without updating stock.

## Deploy to GitHub Pages

This repository includes a GitHub Actions workflow at `.github/workflows/deploy-pages.yml` that deploys the site on every push to `main`.

### 1) Push this project to GitHub

Create a GitHub repository, then push this folder to the `main` branch.

### 2) Enable GitHub Pages

In your repository:

1. Go to **Settings → Pages**
2. Set **Source** to **GitHub Actions**

After your next push, the site will be published at:

- `https://<your-github-username>.github.io/<your-repo-name>/`

## Google OAuth + Drive setup for production

Because this app uses Google OAuth in the browser, it must run on an HTTP(S) origin (not `file://`).

### 1) Configure OAuth client

In **Google Cloud Console → APIs & Services → Credentials**:

1. Open your OAuth 2.0 Client ID
2. Ensure client type is **Web application**
3. Add this to **Authorized JavaScript origins**:
   - `https://<your-github-username>.github.io`
   - Add `http://localhost:8000` too if you test Google sign-in in the local preview.

   Also add the exact deployed app URL to **Authorized redirect URIs**:

   - `https://<your-github-username>.github.io/<your-repo-name>/`

   The app uses the popup flow normally and falls back to this redirect when browser popup blocking prevents Google sign-in.

### 2) Configure consent screen

In **OAuth consent screen**:

- If app is in testing mode, add each family member Google account as a **Test user**
- If you want anyone to sign in without being added manually, publish the app

### 3) Enable API

In **APIs & Services → Library**, enable **Google Drive API**.

### 4) Update app config

Edit [`config.js`](./config.js):

- `googleOAuthClientId`: your OAuth Web Client ID
- `googleDriveFolderId`: the Drive folder ID to store recipes

If you want one shared family folder, share that folder with each family member account with edit access.

Select **Connect Drive** in the app before saving to the shared collection. A connected save writes `recipes/<recipe-name-slug>/<recipe-name-slug>.json` inside the configured folder (for example `creamy-tomato-pasta/creamy-tomato-pasta.json`). Renaming a recipe updates both the folder name and JSON filename on Drive. A save that says **on this device** stays in that browser. To share it, connect to Drive, open the recipe, and save it again.

After the first successful connection, the browser remembers the short-lived Google access token on that device and restores Drive automatically when the app is reopened. The app silently renews the token before it expires while Google still has an authorized sign-in for the browser. Because browser OAuth does not provide a permanent refresh token, a new connection may still be required if the Google authorization is revoked, the browser sign-in changes, or its site data is cleared.

The app ships with a tiled default background at `backgrounds/default.png`. If the root Drive folder also contains `backgrounds/default.png`, that Drive image overrides the built-in one while Drive is connected.

Google Drive edit access and permission for the OAuth app are separate. The configured shared-folder workflow uses Google's full `drive` scope because the app needs access to a folder and files that it did not create. The account must still be shared on the folder with edit access. In Google Auth Platform's **Data Access** page, ensure the Google Drive scope is declared for the OAuth consent screen.
