## Route Map
- /: Dashboard showing all recipes and filtering controls.
- /recipe/:id: View, edit, or delete a specific recipe.
- /add: Create a new recipe via form input.
- /cook/:id: Interactive cooking mode interface.
- /pantry: Manage personal ingredient stock levels.
- /settings: Global country-to-color configuration.

### Dashboard
- Header: Logo, SearchBar, FilterBar (Ingredient, Time, Rating, Origin, Meat, PotCount), LayoutToggle (Grid/List).
- Main: RecipeGrid containing RecipeCard instances.
- RecipeCard: Displays recipe image, title, rating, and origin color strip. Reads from local Drive-sync cache.

### RecipeDetail
- Header: EditButton, DeleteButton, BackButton.
- Content: RecipeHeader (Title, Tags, OriginColor), IngredientsList (highlights missing items against local Pantry state), StepsView (bundled by ingredient), GalleryView.

### AddRecipe
- Header: Title "New Recipe", SaveButton.
- Form: InputRecipeName, InputOrigin, InputImages, IngredientListManager, StepBuilder.
- StepBuilder: Input fields for Action (Cook/Add), IngredientSelector (popups), Method (Fry/Simmer/Boil), HeatLevel (High/Med/Low), Duration (Minutes).

### CookingMode
- Header: ProgressTracker, ScreenAwakeToggle.
- Body: CurrentStepCard (Large text for step instructions), TimerWidget (Start/Stop/Reset), BackButton, NextButton.

### Pantry
- Header: Title "My Ingredients".
- Content: IngredientCategoryTabs (Meat, Fish, Dairy, Veg, Starch), InventoryTable (Checkboxes for stock status).

## Component Inventory
- NavBar: Primary horizontal navigation (Home, Pantry, Settings).
- RecipeCard: Standard container for recipe preview metadata.
- IngredientSelector: Modal to choose ingredients from predefined categories.
- StepForm: Inputs for modular step definitions.
- TimerWidget: Controls for duration tracking in cooking mode.

## Data Management
- Source of Truth: Google Drive folder structure /recipes/[recipeId]/recipe.json and /recipes/[recipeId]/[images].
- Local State: Pantry inventory (JSON in browser localStorage), User settings (LocalStorage).