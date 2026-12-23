# Managed Node backend

This directory contains the previous managed Node service for Google sign-in and Drive. The [Neon API](../docs/neon.md) still uses its Google identity verification. See the [Apps Script guide](../apps-script/AGENTS.md) for the Drive fallback.

| Area | Start here |
| --- | --- |
| HTTP routes, CORS, and service configuration | [server.mjs](server.mjs) |
| Visitor sign-in, roles, and sessions | [auth.mjs](auth.mjs) and [auth tests](../tests/backend-auth.test.mjs) |
| Recipe and photo permissions, validation, and catalog responses | [catalog.mjs](catalog.mjs) |
| Drive API requests and access token refresh | [drive-store.mjs](drive-store.mjs) and [storage-credentials.mjs](storage-credentials.mjs) |
| Owner authorization for Drive storage | [authorize-storage.mjs](authorize-storage.mjs) |
| Account preference storage | [preferences.mjs](preferences.mjs) |

For rollout and configuration, see the [backend deployment guide](../docs/google-auth-drive.md#backend-deployment-and-cutover) and [deployment files](../deploy/AGENTS.md). For the browser client, start with [cookbookConnection.js](../frontend/cookbookConnection.js).
