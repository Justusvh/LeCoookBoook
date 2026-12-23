# Build and release scripts

- [stamp-version.cjs](stamp-version.cjs) writes root `version.js` and updates the release badge in `index.html`.
- [stage-pages.cjs](stage-pages.cjs) copies an explicit set of public files into a new output directory, applies optional overrides to the staged [browser config](../frontend/config.js), and adds content-based cache keys to script and stylesheet references.
- [prepare-apps-script-release.cjs](prepare-apps-script-release.cjs) compares the deployed and release commits and prepares a syntax-checked Apps Script bundle when the runtime changes. Follow the [Apps Script rollout guide](../docs/apps-script.md#deploy-or-upgrade).

The [Pages workflow](../.github/workflows/static.yml) runs the version stamping and staging scripts. See [stage-pages.test.cjs](../tests/stage-pages.test.cjs) and [version-stamp.test.cjs](../tests/version-stamp.test.cjs) for coverage and the [development guide](../docs/development.md#deploy-to-github-pages) for release behavior.
