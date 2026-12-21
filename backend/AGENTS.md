# Managed Node backend

This service runs the server-managed Google sign-in and Drive connection. See the [Apps Script guide](../apps-script/AGENTS.md) for the separate Apps Script service.

| Area | Start here |
| --- | --- |
| HTTP routes, CORS, and service configuration | [server.mjs](server.mjs) and [HTTP tests](../tests/backend-http.test.mjs) |
| Visitor sign-in, roles, and sessions | [auth.mjs](auth.mjs) and [auth tests](../tests/backend-auth.test.mjs) |
| Recipe and photo permissions, validation, and catalog responses | [catalog.mjs](catalog.mjs) and [storage tests](../tests/backend-storage.test.mjs) |
| Drive API requests and access token refresh | [drive-store.mjs](drive-store.mjs), [storage-credentials.mjs](storage-credentials.mjs), and [credential tests](../tests/storage-credentials.test.mjs) |
| Owner authorization for Drive storage | [authorize-storage.mjs](authorize-storage.mjs) and [storage authorization tests](../tests/backend-storage-authorization.test.mjs) |
| Account preference storage | [preferences.mjs](preferences.mjs) and [HTTP tests](../tests/backend-http.test.mjs) |

For rollout and configuration, see the [backend deployment guide](../docs/google-auth-drive.md#backend-deployment-and-cutover) and [deployment files](../deploy/AGENTS.md). For the browser client, start with [cookbookConnection.js](../frontend/cookbookConnection.js).
