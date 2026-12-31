---
name: cookbook-deploy
description: Release Le CoookBoook to production on an explicit deploy request, including pending finalised work, Neon dependencies, GitHub Pages and live verification. Also handles finalise and deploy together.
---

# Deploy the cookbook

Read the release checkout's [finish workflow](../../../AGENTS.md#finish-a-task) and [Neon rollout](../../../docs/neon.md#production-rollout). A request to document, review or preview a deployment does not authorize a release.

1. Fetch `origin/main` and known delivery branches. Establish the release scope from current intended work and previously finalised updates awaiting deployment. Distinguish pending releases from work still under review. Compare the intended revision, deployed Pages commit, Neon Function and schema. Account for backend changes already present in Pages.
2. Follow the [Git checklist](../../../AGENTS.md#git) and [regression instructions](../../../docs/development.md#regression-tests). Prepare and review the release revision before triggering Pages.
3. Apply required production schema changes and deploy the Function from that revision before landing a dependent frontend. Keep the existing production project, writable configuration and endpoint. Verify the Function using the [Neon checks](../../../docs/neon.md#verify-the-live-neon-cookbook). If access or verification fails, hold the dependent Pages release and report the blocker. Drive rollback requires an explicitly authorized [rollback](../../../docs/neon.md#drive-migration-and-rollback).
4. Land the approved revision on `origin/main` through the repository's normal delivery path. Track **Deploy static content to Pages** in [static.yml](../../../.github/workflows/static.yml) for the actual release SHA. Follow [live deployment](../../../AGENTS.md#live-deployment) for existing or superseded runs.
5. Confirm the deployed configuration and full commit in cache-busted [version.js](https://justusvh.github.io/LeCoookBoook/version.js). Smoke-test the affected live behavior. Report [the live URL](https://justusvh.github.io/LeCoookBoook/), verified SHA, backend rollout and any limitations.

Keep the chat open for deploy-only requests. When the user also asked to finalise, complete [finalisation](../cookbook-finalise/SKILL.md) including archiving after all requested checks succeed.
