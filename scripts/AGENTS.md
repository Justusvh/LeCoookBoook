# Build and release scripts

- [stamp-version.cjs](stamp-version.cjs) uses the GitHub Actions run number, attempt, and commit to write build metadata to `version.js` and update the fallback badge in `index.html`.
- [stage-pages.cjs](stage-pages.cjs) copies an explicit list of browser files into a new output directory. It stages the Neon URL, the optional legacy guest favourites scope, and the privacy policy, then fingerprints local scripts and stylesheets from the staged bytes. Leave the Neon URL unset for a browser-only preview. Run `node scripts/stage-pages.cjs --help` from the repository root for options.
- [preview.mjs](preview.mjs) stages the current browser files and runs the current Neon Function locally against `cookbook-staging`. Start it with `npm run preview`. [Preview setup](../docs/neon.md#stage-and-preview)
- [prepare-apps-script-release.cjs](prepare-apps-script-release.cjs) compares Apps Script runtime files at two Git commits. If they differ, it prepares syntax-checked release and baseline bundles for an operator to review and apply. Use the preserved Drive worktree for recovery builds and Apps Script releases. [Apps Script rollout](../docs/apps-script.md#deploy-or-upgrade)

The [Pages workflow](../.github/workflows/static.yml) stamps the version before staging. The [staging tests](../tests/stage-pages.test.cjs) cover the public file list, config overrides, and cache keys. The [version tests](../tests/version-stamp.test.cjs) cover release numbering and metadata.
