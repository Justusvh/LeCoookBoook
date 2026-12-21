# Pages build scripts

- [stamp-version.cjs](stamp-version.cjs) writes root `version.js` and updates the local script and style cache keys in `index.html`.
- [stage-pages.cjs](stage-pages.cjs) copies an explicit set of public files into a new output directory and applies optional overrides to the staged [browser config](../frontend/config.js).

The [Pages workflow](../.github/workflows/static.yml) runs both scripts. See [stage-pages.test.cjs](../tests/stage-pages.test.cjs) and [version-stamp.test.cjs](../tests/version-stamp.test.cjs) for coverage and the [development guide](../docs/development.md#deploy-to-github-pages) for release behavior.
