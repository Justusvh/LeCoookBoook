## Route Map
- /: Dashboard showing all recipes and filtering controls.
- /recipe/:id: View, edit, or delete a specific recipe.
- /add: Create a new recipe via form input.
- /cook/:id: Interactive cooking mode interface.
- #/shopping-list: Automatically build a shopping checklist from selected recipes and servings.
- /settings: Theme, per-browser default units, and global country-to-color configuration.

### Dashboard
- Header: Logo, SearchBar, FilterBar (Time, Rating, Origin, Meat, PotCount), LayoutToggle (Grid/List).
- Main: RecipeGrid containing RecipeCard instances.
- RecipeCard: Displays recipe image, title, rating, and origin color strip. Reads from local Drive-sync cache.

### RecipeDetail
- Header: EditButton, DeleteButton, BackButton.
- Content: RecipeHeader (Title, Tags, OriginColor), IngredientsList (amounts scale with selected servings and follow default units, with a temporary per-recipe swap), AddToShoppingListButton, StepsView (bundled by ingredient), GalleryView.

### AddRecipe
- Header: Title "New Recipe", SaveButton.
- Form: InputRecipeName, InputOrigin, InputImages, IngredientListManager, StepBuilder.
- StepBuilder: Input fields for Action (Cook/Add), IngredientSelector (popups), Method (Fry/Simmer/Boil), HeatLevel (High/Med/Low), Duration (Minutes).

### CookingMode
- Header: ProgressTracker, ScreenAwakeToggle.
- Body: CurrentStepCard (Large text for step instructions), TimerWidget (Start/Stop/Reset), BackButton, NextButton.
- Finish: Save cooking history and return directly to the recipe.

### Shopping List
- Header: Title "Shopping list" and a top-right Metric / Imperial switch; list actions include copy, print, and clear.
- Content: Recipe picker with selection checkboxes and per-recipe servings alongside a combined ingredient checklist that recalculates automatically as selections or serving counts change.
- Quantities: Merge compatible units and retain incompatible measures as separate rows. Follow Settings default units, falling back to metric for Recipe default: g/kg and mL/L, including spoon amounts. Imperial view uses oz/lb and imperial fl oz/pints. Keep counts, descriptive text, and package structure intact while converting recognized content weights.
- Persistence: Automatically save selected recipes, calculated quantities, checked items, and the selected unit system in this browser. Switching units updates the checklist, source quantities, copy, and print without changing recipe data or checked items.

### Settings
- Default units: Recipe default, Metric, or Imperial, saved for this browser. Recipe default is the initial preference and shows recipe measurements as written; Metric and Imperial convert recipe ingredients and cooking prep.
- A changed default clears temporary recipe swaps and resets the shopping-list units to the new preference, with metric as the fallback for Recipe default. Recipes, serving counts, and checked shopping items are preserved.

## Component Inventory
- NavBar: Primary horizontal navigation (Home, Shopping list, Settings).
- RecipeCard: Standard container for recipe preview metadata.
- IngredientSelector: Modal to choose ingredients from predefined categories.
- StepForm: Inputs for modular step definitions.
- TimerWidget: Controls for duration tracking in cooking mode.

## Data Management
- Source of Truth: Google Drive folder structure /recipes/[recipeId]/recipe.json and /recipes/[recipeId]/[images].
- Local State: Shopping list, cooking history, and user settings in separate browser localStorage records.
