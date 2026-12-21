# Managed backend deployment

- [lecoookboook@.service](lecoookboook@.service) runs the backend under systemd and supplies its persistent state directory.
- [Caddyfile.example](Caddyfile.example) shows preview site hosting and reverse proxy settings for the API.
- [backend.env.example](backend.env.example) and [backend.secrets.example](backend.secrets.example) list the two host-side configuration files. Keep real secret values on the backend host.
- [smoke-check.mjs](smoke-check.mjs) verifies backend health, public or private catalog access, write protection, CORS, and the Google sign-in redirect.

Start with the [staging and production rollout](../docs/google-auth-drive.md#staging-and-production-rollout) for setup and smoke-check commands. The server entry point is [backend/server.mjs](../backend/server.mjs). GitHub Pages automation lives under [workflows](../.github/workflows/AGENTS.md).
