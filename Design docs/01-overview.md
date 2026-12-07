## Product Overview

Le CoookBoook is a web-based recipe management application designed for families and friends to collectively curate, organize, and execute cooking recipes via a shared Google Drive repository. It turns selected recipes into shopping lists and provides an interactive, distraction-free cooking interface.

## User Journeys

1. Creating a Recipe: User clicks Add Recipe, chooses a category, enters details, adds modular steps using the input assistant, uploads images, and saves. The app creates a dedicated recipe folder inside its category folder in Google Drive, containing the JSON and binary image files.

2. Planning Shopping: User opens Shopping list and selects recipes and servings. The combined checklist recalculates and saves locally whenever a selection or serving count changes. The user checks off items while shopping and can copy or print the list.

3. Cooking a Meal: User selects a recipe from the Grid view, clicks Cook, enters the interactive cooking mode where they follow steps with built-in timers, and marks the recipe as cooked upon completion.

## Scope

In Scope: Google Drive file-based CRUD, shared cookbook configuration, category-grouped recipe grid/list views and filtering, recipe creator with modular step builder, recipe-generated shopping lists, cooking mode with timers and wake-lock, and personal theme/unit preferences.

Out of Scope: Social networking features, automated grocery ordering, nutritional analysis, and collaborative editing with conflict resolution (manual reloads required for shared state).

## Assumptions and Decisions

- The Google Drive API will be accessed via the Google Identity Services client-side library.
- Images are stored as .webp files for performance.
- Ingredient icons are provided by a bundled SVG icon library.
- High heat = 200°C (392°F), Medium = 150°C (302°F), Low = 80°C (176°F).
- The app uses a single-page application (SPA) architecture using native Web Components for modularity.

## Screen List

- Dashboard: Grid/List view grouped by category, with category filtering and search functionality. Recipes without categories appear under Uncategorized.
- Recipe Detail: Full view of ingredients, steps, and images for a specific recipe.
- Recipe Editor: Form interface to create or update a JSON recipe card.
- Cooking Mode: Full-screen interface displaying individual steps, timers, and progress indicators.
- Shopping List: Recipe selection, servings, combined ingredient checklist, copy, and print.
- Settings includes personal theme, background appearance, default servings, and default units. The connected Drive folder owner also sees shared categories and cuisine colors.

## Success Criteria

- Ability to perform a full CRUD cycle on a recipe stored in a Google Drive folder.
- Category changes survive save and reload. An explicit save by the recipe author or the configured Drive folder owner moves the existing recipe folder. Legacy flat layouts remain readable alongside categorized recipes, preserving recipe IDs and photos.
- Shared cookbook settings load from `cookbook-settings.json`. Only the configured Drive folder owner can change shared categories and cuisine colors in Settings. Shared saves detect conflicting remote changes, and browser preferences stay personal.
- Cooking mode correctly bundles steps and provides functioning timers.
- Shopping lists scale selected recipes and combine compatible amounts without losing descriptive quantities. They follow the saved default units, using metric when Recipe default is selected. A saved Metric / Imperial switch changes the list display, copy, and print without changing shared recipe data.
- All six dashboard filters allow multiple selections, matching any selected option within each filter and every active filter group. Selecting Vegetarian also selects Vegan by default; either checkbox can then be adjusted independently. Recipes display only their saved classification, so Vegan recipes show only Vegan while retaining vegetarian search matches.
- Ingredient-aware conversion uses curated mass equivalents for recognized solids; liquids and unknown ingredient densities remain volumes. Original saved quantities and the original-units option remain available.
- Interface remains fully functional when offline after initial load, provided user has cached assets.
- Device screen remains active during the execution of the Cooking Mode.
