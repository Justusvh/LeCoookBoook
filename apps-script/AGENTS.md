# Google Apps Script web app

This project serves the public cookbook from Drive and handles Google sign-in, contributor access, shared edits, and account preferences.

| Area | Start here |
| --- | --- |
| Web requests, action dispatch, and public catalog cache | [Code.gs](Code.gs) and [route tests](../tests/apps-script-routes.test.cjs) |
| Drive recipes, photos, settings, and preferences | [Drive.gs](Drive.gs) and [Drive tests](../tests/apps-script-drive.test.cjs) |
| Google identity, sessions, and runtime permissions | [Auth.gs](Auth.gs), [appsscript.json](appsscript.json), and [auth tests](../tests/apps-script-auth.test.cjs) |
| Contributor invitations, roster, and roles | [Members.gs](Members.gs) and [route tests](../tests/apps-script-routes.test.cjs) |

Use the [Apps Script setup and rollout guide](../docs/apps-script.md) for Drive ownership, script properties, and deployment. On the browser side, start with [cookbookConnection.js](../frontend/cookbookConnection.js) for requests and sign-in, and [recipeService.js](../frontend/recipeService.js) for recipe and photo operations.
