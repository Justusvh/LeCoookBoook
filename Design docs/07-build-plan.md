## Phase 1: Core Foundation
- File: index.html (Main SPA structure).
- File: styles.css (CSS variables and layout).
- File: app.js (Google Drive API auth flow using Google Identity Services).
- Criteria: User can login via Google and see the root file structure.

## Phase 2: Data & Recipe Creation
- File: recipeService.js (Handles JSON CRUD operations in Google Drive).
- File: forms.js (Recipe form logic and Regex parsing for modular steps).
- Criteria: Save a recipe JSON to Drive; load and display it in the grid.

## Phase 3: Cooking Mode & Inventory
- File: inventory.js (Manage LocalStorage ingredient stock).
- File: cookMode.js (Fullscreen logic, timer, and state machine).
- Criteria: "Cook" button activates fullscreen; missing ingredients are highlighted against Stock list.

## QA Checklist
1. Authenticate with Google Drive.
2. Create a recipe with at least 3 steps and 2 shared ingredients.
3. Verify shared ingredients are bundled in the UI.
4. Change stock in Inventory and see recipe highlighting update.
5. Launch Cooking Mode and verify "Next/Back" navigation.
6. Test timer start/stop/reset.
7. Verify image upload works in the recipe card.
8. Ensure all touch targets are at least 44px.
9. Test empty state display.
10. Confirm dark/light modes are handled via CSS variables if system toggle exists.