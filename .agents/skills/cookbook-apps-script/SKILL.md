---
name: cookbook-apps-script
description: Maintain, test, or release the Le CoookBoook Apps Script Drive fallback and audit its published recipes and photos. Use for Apps Script sign-in, contributor access, preferences, shared saves, and authorized Drive rollbacks. Production Neon work follows the repository's Neon guide.
---

# Le CoookBoook Apps Script

Read the workspace instructions when present and the selected checkout's [AGENTS.md](../../../AGENTS.md) before running project commands. Use the [Neon guide](../../../docs/neon.md) for production releases and public recipe audits. For Drive fallback work, follow the [Apps Script guide](../../../docs/apps-script.md) and use the source and tests from the intended release revision. Use the Drive recovery worktree for requests explicitly targeting that branch.

## Audit published recipes

Use the anonymous `publicCatalog` API for Drive fallback audits. Follow [Audit published recipes without the UI](../../../docs/apps-script.md#audit-published-recipes-without-the-ui) for the HTTP request, endpoint discovery, and headless measurement checks. Drafts and mutations require an authorized cookbook session.

## Release the Drive fallback

For an Apps Script release, compare the targeted `/exec` version with the intended source independently of the Pages build. Follow the [Apps Script release reference](references/release.md) for identifying the deployment, applying source, and verifying it. Switching Pages from Neon to Drive requires the approved [rollback procedure](../../../docs/neon.md#drive-migration-and-rollback).

## Find the affected code

| Area | Entry points |
| --- | --- |
| Web app actions, response format, public catalog cache | `apps-script/Code.gs`, `frontend/cookbookConnection.js` |
| Drive reads and writes, recipe fields, photo projection, account preferences | `apps-script/Drive.gs`, `frontend/recipeService.js` |
| Google identity, callback, and sessions | `apps-script/Auth.gs`, `apps-script/appsscript.json`, `frontend/cookbookConnection.js` |
| Contributor roster and roles | `apps-script/Members.gs`, Settings in `frontend/app.js` |

## When to test

During iteration, maintain coverage in `tests/apps-script-*.cjs` and the affected client tests, including `tests/cookbook-connection.test.cjs` and `tests/recipe-service.test.cjs`. These tests fake Google services. Run automated tests and manual checks only for `finalise` (`finalize`), `deploy`, or both. Follow the working revision's development guide for test commands.

When finalising or deploying recipe structure changes, use a test cookbook. Enter or import a recipe, save and reload it through the affected writer and reader, then verify the public and cooking views. Check both the warm catalog update in `Code.gs` and a fresh Drive scan via `exportCatalog` in `Drive.gs`.

## Preserve the live contract

- The Drive fallback serves the anonymous `publicCatalog` and linked photos from the private Drive cookbook folder. App saves update the published catalog. To publish direct Drive edits, the owner runs `refreshPublishedCatalog` in the Apps Script editor.
- Load the public cookbook independently of sign-in restoration. Check public reads, session/role resolution, and preferences separately when investigating a slow refresh.
- Visitor OAuth establishes identity. The deployment's Google account grants Drive access separately. Authorization is enforced in Apps Script. Contributors can create, edit, rate, and remove shared recipes. Admins manage shared settings and contributor removal and can resolve drafts from the former approval flow. Signed-in readers can sync their own preferences. Direct Google Drive and the managed Node backend have their own permissions.
- Preserve access boundaries in the response and UI. Full roster email addresses belong in the admin-only contributor response. Public recipes and contributor views exclude creator emails. Personal preferences belong to the authenticated identity in private storage.
- Preserve recipe fields across both catalog paths. A deployed script once dropped prepared components. If a response reports `catalogRefreshFailed`, check whether Drive already saved the recipe before retrying.
