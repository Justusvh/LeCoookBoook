# Neon backend

This folder contains the production cookbook API, Postgres storage, and photo processing. GitHub Pages serves the browser app. The root [`neon.ts`](../neon.ts) configures the `cookbook` Function and the public-read `recipe-photos` bucket. Use the [Neon guide](../docs/neon.md) for staging, production rollout, public checks, and Drive recovery.

| File | What it contains |
| --- | --- |
| [function.mjs](function.mjs), [database.mjs](database.mjs) | Function entry point, runtime configuration, and Postgres connection pool |
| [handler.mjs](handler.mjs), [auth.mjs](auth.mjs) | HTTP routes, Google sign-in, session handling, and request access checks |
| [google-identity.mjs](google-identity.mjs) | Google identity verification and browser sign-in handoff |
| [store.mjs](store.mjs) | Catalog reads and deltas, recipe and rating transactions, save receipts, contributors, and preferences |
| [schema.sql](schema.sql), [migrate.mjs](migrate.mjs) | Postgres schema and command that applies it to the database selected by `DATABASE_URL` |
| [photos.mjs](photos.mjs) | WebP variants, Object Storage uploads, and public photo URLs |
| [import-public.mjs](import-public.mjs), [export-private.gs](export-private.gs) | Drive-to-Neon import and temporary owner-only Apps Script export helper |

Coordinate API changes with [cookbookConnection.js](../frontend/cookbookConnection.js) and [recipeService.js](../frontend/recipeService.js). Keep public catalog responses limited to published data. The signed-in session supplies role, preferences, and the recipe access and rating data for that account.

The public catalog revision, recipe display version, and recipe content version serve different purposes. A rating changes the public view while keeping an editor's content version valid. Recipe writes use a save ID and receipt so a retry can confirm the original write. Preserve those contracts across recipe, photo, and catalog changes.

The [Neon tests](../tests/AGENTS.md) cover route, store, photo, and export behavior. Reserve tests and acceptance checks for [finalisation or deployment](../AGENTS.md#when-to-test). Use a separate Neon branch for live acceptance and keep database credentials and owner exports in private storage.
