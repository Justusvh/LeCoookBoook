## Route Map
- /: Dashboard showing recipes grouped by category and filtering controls.
- /recipe/:id: View, edit, or delete a specific recipe.
- /add: Create a new recipe via form input.
- /cook/:id: Interactive cooking mode interface.
- #/shopping-list: Automatically build a shopping checklist from selected recipes and servings.
- /settings provides personal appearance, default servings, and default units. The connected Drive folder owner can also edit shared categories and cuisine colors.

### Dashboard
- The header contains the logo, search, Category, Time, Rating, Cuisine, Meat, and Pot count filters, and the grid or list toggle.
- Category, Cuisine, and Meat allow multiple selections. Recipes match any selected choice within each of those filters and every active filter. Time and pot count each use one inclusive maximum, and rating uses one inclusive minimum. Pot count thresholds come from saved recipe counts.
- Main: Category sections with headings and horizontal separators, each containing a RecipeGrid. Empty categories are hidden. Existing custom recipe categories remain visible even if removed from the configured choices.
- RecipeCard displays a recipe image, title, category, rating, and cuisine color strip from the local Drive-sync cache.
- Dietary labels: Recipes display only their saved classification, so Vegan recipes show only Vegan. Selecting Vegetarian also selects Vegan by default; either checkbox remains independently adjustable. Vegan alone matches only Vegan recipes, and vegetarian search includes both classifications.

### RecipeDetail
- The transparent toolbar contains Recipes/Back and shows Edit to the recipe author or the configured Drive folder owner. Individual buttons retain their own background for legibility.
- The recipe header shows the title, tags, and cuisine color. The detail also includes the ingredients list, Add to shopping list, the steps, and the gallery. Amounts scale with selected servings and follow default units, with a temporary per-recipe swap.
- AddToShoppingListButton: First add stays on the recipe and shows Added ✓. A subsequent click opens the list when its saved recipe snapshot and servings still match; a changed recipe or serving count is added or updated first.

### AddRecipe
- Header: Title "New Recipe", SaveButton.
- The form includes recipe name, category, cuisine, images, ingredients, and steps. Category choices come from shared cookbook settings, and existing custom categories remain editable. Pot and pan counts accept nonnegative whole numbers.
- StepBuilder: Input fields for Action (Cook/Add), IngredientSelector (popups), Method (Fry/Simmer/Boil), HeatLevel (High/Med/Low), Duration (Minutes).

### CookingMode
- Header: ProgressTracker, ScreenAwakeToggle.
- Body: CurrentStepCard (Large text for step instructions), TimerWidget (Start/Stop/Reset), BackButton, NextButton.
- Finish: Save cooking history and return directly to the recipe.

### Shopping List
- Header: Title "Shopping list" and a top-right Metric / Imperial switch; list actions include copy, print, and clear.
- Content: Recipe picker with selection checkboxes and per-recipe servings alongside a combined ingredient checklist that recalculates automatically as selections or serving counts change.
- Quantities: Merge compatible units and retain incompatible measures as separate rows. Follow Settings default units, falling back to metric for Recipe default: g/kg and mL/L, including spoon amounts. Imperial view uses oz/lb and imperial fl oz/pints. Keep counts, descriptive text, and package structure intact while converting recognized content weights.
- Ingredient-aware measures: Use curated exact ingredient-name matches to convert recognized baking solids from volume to mass before merging. Stock and other liquids remain volumes; unknown ingredient densities are not guessed.
- Persistence: Automatically save selected recipes, calculated quantities, checked items, and the selected unit system in this browser. Switching units updates the checklist, source quantities, copy, and print without changing recipe data or checked items.

### Settings
- Cookbook settings for categories and cuisine colors appear only for the connected owner of the configured Drive folder. Changes save to the shared Drive root.
- Your preferences: Theme, background selection/appearance, default servings, and default units, stored only in this browser. Background offers a visual radio picker for Default, Christmas, and Easter, plus live-preview Visibility/Saturation sliders and Reset.
- Default units: Recipe default, Metric, or Imperial, saved for this browser. Recipe default is the initial preference and shows recipe measurements as written; Metric and Imperial convert recipe ingredients and cooking prep.
- A changed default clears temporary recipe swaps and resets the shopping-list units to the new preference, with metric as the fallback for Recipe default. Recipes, serving counts, and checked shopping items are preserved.

## Component Inventory
- NavBar: Primary horizontal navigation (Home, Shopping list, Settings).
- RecipeCard: Standard container for recipe preview metadata.
- IngredientSelector: Modal to choose ingredients from predefined categories.
- StepForm: Inputs for modular step definitions.
- TimerWidget: Controls for duration tracking in cooking mode.

## Data Management
- Source of Truth: Root cookbook-settings.json plus category folders under /recipes/, containing each recipe folder and its JSON/photos. Readers support root-level legacy recipe folders, flat /recipes/ folders, and categorized folders concurrently.
- Migration: Normalize legacy recipe data in memory. Move or rename a folder only on an explicit authorized recipe save; retain recipe IDs, author data, photo attachments, and unknown fields.
- Local State: Shared settings cache scoped to the configured Drive folder; shopping list, cooking history, and personal preferences in separate browser localStorage records.
