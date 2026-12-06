# Le CoookBoook

Static recipe app with optional Google Drive sync.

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
