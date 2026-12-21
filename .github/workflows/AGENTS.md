# GitHub Actions workflows

- [test.yml](test.yml) runs the Node.js 22 test suite on pushes and pull requests. Find coverage by area in the [tests guide](../../tests/AGENTS.md).
- [static.yml](static.yml) runs tests, stamps the build revision, stages the public site, and uploads and deploys the Pages artifact from `main`. See [stamp-version.cjs](../../scripts/stamp-version.cjs) for version metadata and [stage-pages.cjs](../../scripts/stage-pages.cjs) for the public file list and runtime configuration overrides.

For repository variables and setup, see [Deploy to GitHub Pages](../../docs/development.md#deploy-to-github-pages). Use the [root guide](../../AGENTS.md#live-deployment) for live release verification.
