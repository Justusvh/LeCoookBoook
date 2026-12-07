## Product Overview

Le CoookBoook is a web-based recipe management application designed for families and friends to collectively curate, organize, and execute cooking recipes via a shared Google Drive repository. It turns selected recipes into shopping lists and provides an interactive, distraction-free cooking interface.

## User Journeys

1. Creating a Recipe: User clicks Add Recipe, enters details, adds modular steps using the input assistant, uploads images, and saves. The app creates a dedicated folder in Google Drive containing the JSON and binary image files.

2. Planning Shopping: User opens Shopping list and selects recipes and servings. The combined checklist recalculates and saves locally whenever a selection or serving count changes. The user checks off items while shopping and can copy or print the list.

3. Cooking a Meal: User selects a recipe from the Grid view, clicks Cook, enters the interactive cooking mode where they follow steps with built-in timers, and marks the recipe as cooked upon completion.

## Scope

In Scope: Google Drive file-based CRUD, recipe card grid/list views, recipe creator with modular step builder, recipe-generated shopping lists, cooking mode with timers and wake-lock, and theme configuration.

Out of Scope: Social networking features, automated grocery ordering, nutritional analysis, and collaborative editing with conflict resolution (manual reloads required for shared state).

## Assumptions and Decisions

- The Google Drive API will be accessed via the Google Identity Services client-side library.
- Images are stored as .webp files for performance.
- Ingredient icons are provided by a bundled SVG icon library.
- High heat = 200°C (392°F), Medium = 150°C (302°F), Low = 80°C (176°F).
- The app uses a single-page application (SPA) architecture using native Web Components for modularity.

## Screen List

- Dashboard: Grid/List view of recipes with filtering and search functionality.
- Recipe Detail: Full view of ingredients, steps, and images for a specific recipe.
- Recipe Editor: Form interface to create or update a JSON recipe card.
- Cooking Mode: Full-screen interface displaying individual steps, timers, and progress indicators.
- Shopping List: Recipe selection, servings, combined ingredient checklist, copy, and print.
- Settings: Theme, per-browser default units (Recipe default, Metric, or Imperial), and global color configuration for recipe origins.

## Success Criteria

- Ability to perform a full CRUD cycle on a recipe stored in a Google Drive folder.
- Cooking mode correctly bundles steps and provides functioning timers.
- Shopping lists scale selected recipes and combine compatible amounts without losing descriptive quantities. They follow the saved default units, using metric when Recipe default is selected. A saved Metric / Imperial switch changes the list display, copy, and print without changing shared recipe data.
- Interface remains fully functional when offline after initial load, provided user has cached assets.
- Device screen remains active during the execution of the Cooking Mode.
