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
- File: inventory.js (Ingredient lookup, settings, origin helpers, and local cooking history).
- File: shoppingList.js (Recipe selection, serving scaling, combined checklist, saved Metric / Imperial display, persistence, copy, and print).
- File: cookMode.js (Fullscreen logic, timer, and state machine).
- Criteria: "Cook" activates fullscreen and Finish saves history and returns directly. Shopping list automatically recalculates and saves compatible amounts whenever selected recipes or servings change, and keeps checked items across reloads when their amounts are unchanged.

## QA Checklist
1. Authenticate with Google Drive.
2. Create a recipe with at least 3 steps and 2 shared ingredients.
3. Verify shared ingredients are bundled in the UI.
4. Select multiple recipes, adjust servings, and verify the shopping checklist updates automatically: compatible quantities combine while descriptive quantities remain intact. Check items and reload to verify persistence; copy and print the list.
   Switch between metric and imperial, reload, and confirm the saved system applies to checklist amounts, source amounts, copy, and print. Check that repeated switching preserves quantities and checked items, and that original recipe data is unchanged.
   Change Default units in Settings through Recipe default, Metric, and Imperial. Verify recipe ingredients and cooking prep follow it, list units reset to the new default (metric for Recipe default), temporary recipe swaps reset, and servings and checked items are preserved across the change and reload.
5. Launch Cooking Mode and verify "Next/Back" navigation.
6. Test timer start/stop/reset.
7. Verify image upload works in the recipe card.
8. Ensure all touch targets are at least 44px.
9. Test empty state display.
10. Confirm dark/light modes are handled via CSS variables if system toggle exists.
