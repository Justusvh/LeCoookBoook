# Apps Script Drive fallback

This web app serves a public catalog and linked photos from a private Google Drive cookbook. It is the fallback for the [production Neon cookbook](../docs/neon.md). Google sign-in identifies visitors. The deploying account provides Drive access.

| File | Responsibility |
| --- | --- |
| [Code.gs](Code.gs) | Web app actions, public catalog snapshots and cache, and the cutover write guard |
| [Drive.gs](Drive.gs) | Recipe and photo storage, legacy drafts, ratings, shared settings, private preferences, and visitor counts |
| [Auth.gs](Auth.gs) | Google sign-in, identity checks, and cookbook sessions |
| [Members.gs](Members.gs) | Contributor roles, signed-in reader roster, and administrator grants and removals |
| [appsscript.json](appsscript.json) | V8 runtime, Apps Script scopes, and web app access settings |

The anonymous catalog and photo actions expose published recipes and their linked photos. Keep personal ratings, author emails, draft data, and preferences out of the public response. The roster includes full email addresses and is restricted to administrators. Direct Drive edits require an owner-run `refreshPublishedCatalog` to update the public snapshot.

When [finalising or deploying](../AGENTS.md#when-to-test) changes to saves or recipe fields, check both incremental publication and a fresh catalog build. Coverage includes the [route tests](../tests/apps-script-routes.test.cjs), [Drive tests](../tests/apps-script-drive.test.cjs), and [auth tests](../tests/apps-script-auth.test.cjs). The browser calls this service from [cookbookConnection.js](../frontend/cookbookConnection.js) and uses the results in [recipeService.js](../frontend/recipeService.js).

Use the [Apps Script guide](../docs/apps-script.md) for the public catalog request, project properties, and deployment. For the write pause and private export used in the Neon cutover, see the [Drive migration and rollback guide](../docs/neon.md#drive-migration-and-rollback).
