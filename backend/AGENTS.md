# Shared Google sign-in and managed Drive server

The production Neon API imports the shared Google sign-in and browser handoff helpers from [auth.mjs](auth.mjs). The other files implement the previous managed Node service that reads and writes recipes in Drive.

| File | Responsibility |
| --- | --- |
| [auth.mjs](auth.mjs) | Shared Google identity verification and handoff helpers, plus in-memory sessions and role allowlists for the Drive server |
| [server.mjs](server.mjs) | Managed Drive HTTP entry point, API routing, CORS, and environment configuration |
| [catalog.mjs](catalog.mjs) | Recipe and photo validation, authorization, catalog responses, and shared settings |
| [drive-store.mjs](drive-store.mjs) | Drive API requests scoped to the cookbook folder |
| [storage-credentials.mjs](storage-credentials.mjs) | Refreshes the Drive storage account's access token |
| [authorize-storage.mjs](authorize-storage.mjs) | Local operator command to obtain the storage refresh token |
| [preferences.mjs](preferences.mjs) | Private account preferences persisted on the managed Drive host |

Check changes to the shared sign-in helpers against the [auth tests](../tests/backend-auth.test.mjs) and [Neon API tests](../tests/neon-handler.test.mjs). Neon stores its own sessions and resolves roles in [neon/auth.mjs](../neon/auth.mjs).

For managed Drive hosting, start with the [configuration guide](../docs/google-auth-drive.md#backend-deployment-and-cutover), [deployment files](../deploy/AGENTS.md), and browser [connection module](../frontend/cookbookConnection.js). The [Apps Script web app](../apps-script/AGENTS.md) has its own runtime and deployment.
