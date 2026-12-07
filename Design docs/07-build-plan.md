## Phase 1: Core Foundation
- File: index.html (Main SPA structure).
- File: styles.css (CSS variables and layout).
- File: app.js (Google Drive API auth flow using Google Identity Services).
- Criteria: User can login via Google and see the root file structure.

## Phase 2: Data & Recipe Creation
- File: recipeService.js (Handles JSON CRUD operations in Google Drive).
- File: forms.js (Recipe form logic and Regex parsing for modular steps).
- Criteria: Save a recipe JSON to Drive; load and display it in the grid.

## Phase 3: Cooking Mode & Shopping Lists
- File: inventory.js (Ingredient lookup, settings, cuisine helpers, and local cooking history).
- File: shoppingList.js (Recipe selection, serving scaling, combined checklist, saved Metric / Imperial display, persistence, copy, and print).
- File: cookMode.js (Fullscreen logic, screen-awake status, prep-only checklist, step ingredient amounts, large timer, and state machine).
- Criteria: "Cook" activates fullscreen and Finish saves history and returns directly. Shopping list automatically recalculates and saves compatible amounts whenever selected recipes or servings change, and keeps checked items across reloads when their amounts are unchanged.

## Phase 4: Shared Cookbook Structure & Categories
- File: cookbookSettings.js (Versioned shared settings, folder-scoped browser cache, category normalization, and cuisine color registration).
- Files: forms.js and recipeImport.js (Category selection, nonnegative whole-number pot counts, and recipe imports that accept `cuisine` or legacy `origin`).
- Files: recipeService.js and app.js (Owner-only shared settings, authorized category relocation, legacy and nested reads, the grouped dashboard, category filtering, and personal Settings).
- Criteria: A category change survives save/reload while keeping recipe IDs and photos. Reading older layouts does not move them. Connected settings saves detect conflicting remote changes and do not include personal preferences.

## Phase 5: Recipe Sections & Advance Prep
- Files: forms.js, cookbookSettings.js, recipeImport.js, and recipeService.js (Recipe schema 3, optional row section titles, advance-prep flag/note, legacy imports, and complete saves that clear removed notes).
- Files: app.js and cookMode.js (Order-preserving section headings, global step numbering, advance-prep card badge and notices, and current cooking section).
- Criteria: Sections and advance timing survive save, reload, and category moves with IDs, photos, authors, ratings, and unknown metadata preserved. Clearing titles/notes or disabling the flag persists. Shopping totals combine compatible amounts across sections. Older recipes retain their layout, without enabling advance prep implicitly.

## Phase 6: Viewer Ratings & Developer Refresh
- Files: recipeService.js and app.js (Five-star viewer ratings, a rating-only Drive operation, pending and error feedback, keyboard controls, and session guards).
- File: devRefresh.js (Fresh app HTML and assets, app-scoped cache cleanup, current-route reload, and preserved browser data/OAuth).
- Criteria: A non-author viewer can save a rating without changing the author or recipe content. Failed rating writes restore the previous stars. Dev refresh loads the latest version and preserves Drive sign-in and all saved user data; failures can be retried on the current page.
- Remaining design extension: Step-specific quantity allocation. The current todo list is complete.

## QA Checklist
1. Authenticate with Google Drive.
2. Create a recipe with at least 3 steps and 2 shared ingredients.
3. Verify shared ingredients are bundled in the UI.
4. Select multiple recipes, adjust servings, and verify the shopping checklist updates automatically: compatible quantities combine while descriptive quantities remain intact. Check items and reload to verify persistence; copy and print the list.
   Switch between metric and imperial, reload, and confirm the saved system applies to checklist amounts, source amounts, copy, and print. Check that repeated switching preserves quantities and checked items, and that original recipe data is unchanged.
   Change Default units in Settings through Recipe default, Metric, and Imperial. Verify recipe ingredients and cooking prep follow it, list units reset to the new default (metric for Recipe default), temporary recipe swaps reset, and servings and checked items are preserved across the change and reload.
5. Launch Cooking Mode and verify "Next/Back" navigation.
6. Test timer start/pause/resume and minute adjustments while running and paused.
7. Verify image upload works in the recipe card.
8. Ensure all touch targets are at least 44px.
9. Test empty state display.
10. Confirm dark/light modes are handled via CSS variables if system toggle exists.
11. Change a recipe category, reload, and confirm the editor, card, category grouping, and filter agree. Verify imports follow shared category choices and preserve legacy Uncategorized recipes.
12. Load flat legacy and nested categorized recipes together. Save one authorized recipe to change its category, and verify only that folder moves while its ID and photos remain intact.
13. Connect as the configured Drive folder owner. Verify that the owner can edit, move, or delete another author's recipe, and that saving preserves authorship. Confirm that contributors can change their own recipes but only the owner sees the shared category and cuisine color controls. Check conflicting category or color saves from two owner sessions, personal preferences, folder-scoped caches, and unsupported shared schemas.
14. Check that the Recipes/Edit toolbar has no shared background box, selecting Vegetarian also checks Vegan, and either checkbox can then be adjusted independently. Verify Vegan alone shows only Vegan recipes, cards and detail pages show only the saved classification, and the saved meat_type is unchanged. Check multiple selections for Category, Cuisine, and Meat, single thresholds for Time, Rating, and Pot count, and clear-selection actions. Save or import a recipe with a larger pot and pan count, then verify the new count appears as a dashboard threshold.
15. Add a recipe to the shopping list and verify the first click stays on the recipe with Added ✓, the next matching click opens the list, and changed servings update the addition first.
16. Compare recognized flour cups with stock cups in recipe ingredients, cooking prep, and shopping totals: metric results should use approximate mass for known flour and volume for stock. Verify unknown densities remain volumes, original values remain available, and import guidance prefers source metric amounts.
17. Preview each background choice and slider extremes in both themes, then leave Settings without saving and verify the saved selection returns. Save, reload, and confirm the personal choice persists; Reset should return the configured image and theme-default sliders. Check matching Drive overrides, cooking mode, mobile layout, and heading contrast, including Easter's transparent background.
18. Open cooking from the recipe and from a direct link. Back from the first checklist should return to that recipe without recording completion. Only ingredients with nonblank prep notes appear; checkmarks survive Next/Back. Compare the step sidebar amounts with the selected servings and unit system, including explicit ingredient IDs, legacy name-derived IDs, and missing quantities. Check desktop side-by-side panels, stacked mobile panels, the larger timer, and both themes. Toggle Screen awake on/off, deny a request, release the lock, and exit while a request is pending; verify the status stays accurate and a late lock is released.
19. Create ingredient sections Sauce/Rice/Sauce and step sections Day before/Cooking. Verify separate contiguous runs, unchanged order, global step numbering, scaled quantities, and selected prep checkmarks. Enable advance prep with a timing note, save and reload, and check the card, recipe, and cooking notice. Clear the note while enabled, then disable the flag and save again; neither should restore the old note. Import schema 3 with duplicate ingredient names in separate components using unique IDs, verify stage resets at section changes and shopping totals, and confirm legacy imports and unsupported-version validation. Check the editor, detail, and cooking layouts at narrow phone widths in both themes.
20. As a non-author viewer, click five stars and then two, use arrow keys/Home/End, and check pending-state duplicate blocking, failure rollback, reload persistence, and unchanged author/content. Navigate away during a pending save and switch Drive sessions; completion must not overwrite another collection's display. Test connected shared and device-only recipes. For Dev refresh, record OAuth and saved browser data, test an asset download failure and retry, then verify fresh app files, the preserved query/route and storage, and a restored Drive connection. Check compact stars and refresh controls on narrow screens in both themes.
