# Build and release scripts

- [stamp-version.cjs](stamp-version.cjs) uses the GitHub Actions run number, attempt, and commit to write build metadata to `version.js` and update the fallback badge in `index.html`.
- [stage-pages.cjs](stage-pages.cjs) copies an explicit list of browser files into a new output directory. It applies the selected backend and privacy policy to the staged config, then updates local script and stylesheet references using the staged file contents. Add new browser files to its public list when the app needs them. Run `node scripts/stage-pages.cjs --help` from the repository root for preview options.
- [preview.mjs](preview.mjs) stages the current browser files and runs the current Neon Function locally against `cookbook-staging`. Start it with `npm run preview`. [Preview setup](../docs/neon.md#stage-and-preview)
- [prepare-apps-script-release.cjs](prepare-apps-script-release.cjs) compares Apps Script runtime files at two Git commits. If they differ, it prepares syntax-checked release and baseline bundles for an operator to review and apply. [Apps Script rollout](../docs/apps-script.md#deploy-or-upgrade)

The [Pages workflow](../.github/workflows/static.yml) stamps the version before staging. The [staging tests](../tests/stage-pages.test.cjs) cover the public file list, config overrides, and cache keys. The [version tests](../tests/version-stamp.test.cjs) cover release numbering and metadata.
