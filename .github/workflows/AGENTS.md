# GitHub Actions workflows

- [test.yml](test.yml) runs **Test recipe app** on pushes and pull requests. It uses Node.js 22, installs the lockfile dependencies with `npm ci`, and runs `node --test`. [Test coverage](../../tests/AGENTS.md)
- [static.yml](static.yml) runs **Deploy static content to Pages** on pushes to `main` and allows manual runs from `main`. It installs dependencies, runs the same tests, stamps the version, stages `_site`, then waits for the uploaded artifact before deploying. Run and rerun version numbers are set by the stamping script. [Build scripts](../../scripts/AGENTS.md)

The staging step supplies the production Neon Function URL and can pass the previous Apps Script URL for existing browser favourites. The [Pages setup](../../docs/development.md#deploy-to-github-pages) lists the variables, and the [root guide](../../AGENTS.md#live-deployment) explains how to verify the released commit.
