# Managed Drive deployment files

These templates and checks support [backend/server.mjs](../backend/server.mjs), the previous managed Node server for Google Drive. The production Neon Function has its own [rollout guide](../docs/neon.md#production-rollout).

| File | Responsibility |
| --- | --- |
| [lecoookboook@.service](lecoookboook@.service) | Runs a staging or production server under systemd and provides its persistent preferences directory |
| [Caddyfile.example](Caddyfile.example) | Serves the preview build and proxies HTTPS requests to the Node API |
| [backend.env.example](backend.env.example) | Host-side settings for URLs, storage folder, role allowlists, and catalog visibility |
| [backend.secrets.example](backend.secrets.example) | Host-side template for client secrets and the Drive refresh token |
| [smoke-check.mjs](smoke-check.mjs) | Checks health, public or private catalog access, anonymous write rejection, CORS, and the Google sign-in redirect |

Use the [staging and production rollout](../docs/google-auth-drive.md#staging-and-production-rollout) for setup and smoke-check commands. Store actual credentials on the backend host. The [GitHub Pages workflow](../.github/workflows/static.yml) deploys browser files separately.
