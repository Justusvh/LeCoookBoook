# Managed Drive server

This folder contains the previous managed Node service for Google Drive. Its sign-in code uses the [Google identity helpers](../neon/google-identity.mjs) that the production Neon API also uses.

| File | Responsibility |
| --- | --- |
| [auth.mjs](auth.mjs) | In-memory sessions and role allowlists for the Drive server |
| [server.mjs](server.mjs) | Managed Drive HTTP entry point, API routing, CORS, and environment configuration |
| [catalog.mjs](catalog.mjs) | Recipe and photo validation, authorization, catalog responses, and shared settings |
| [drive-store.mjs](drive-store.mjs) | Drive API requests scoped to the cookbook folder |
| [storage-credentials.mjs](storage-credentials.mjs) | Refreshes the Drive storage account's access token |
| [authorize-storage.mjs](authorize-storage.mjs) | Local operator command to obtain the storage refresh token |
| [preferences.mjs](preferences.mjs) | Private account preferences persisted on the managed Drive host |

The [auth tests](../tests/backend-auth.test.mjs) and [Neon API tests](../tests/neon-handler.test.mjs) cover the shared sign-in helpers. Run them only when [finalising or deploying](../AGENTS.md#when-to-test). Neon stores its own sessions and resolves roles in [neon/auth.mjs](../neon/auth.mjs).

For managed Drive hosting, use the preserved Drive revision, the [configuration guide](../docs/google-auth-drive.md#backend-deployment-and-cutover), and the [deployment files](../deploy/AGENTS.md). The [Apps Script web app](../apps-script/AGENTS.md) has its own runtime and deployment.
