You are building an application from the specification below. Implement it completely and literally: every screen, field, state and style rule described here must exist in the finished product. Where the specification is silent, make the smallest sensible decision and keep going.

App name: Le CoookBoook
Target stack: A HTML file that can stored the database 

What it is: A collaborative, browser-based recipe library using Google Drive as a persistent storage backend for shared JSON recipe files and image assets.

Treat each numbered section as binding. Work through the build plan in order, and finish with the acceptance checklist at the end of it.



---

# 1. App overview

## Product Overview

Le CoookBoook is a web-based recipe management application designed for families and friends to collectively curate, organize, and execute cooking recipes via a shared Google Drive repository. The application excels at bridging the gap between inventory management and step-by-step culinary execution by automatically calculating ingredient requirements and providing an interactive, distraction-free cooking interface.

## User Journeys

1. Creating a Recipe: User clicks Add Recipe, enters details, adds modular steps using the input assistant, uploads images, and saves. The app creates a dedicated folder in Google Drive containing the JSON and binary image files.

2. Updating Pantry: User accesses the Settings/Pantry tab, toggles available ingredients from a master list, and saves locally to the browser's LocalStorage.

3. Cooking a Meal: User selects a recipe from the Grid view, clicks Cook, enters the interactive cooking mode where they follow steps with built-in timers, and marks the recipe as cooked upon completion.

## Scope

In Scope: Google Drive file-based CRUD, recipe card grid/list views, recipe creator with modular step builder, ingredient inventory tracking, cooking mode with timers and wake-lock, and theme configuration.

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
- Pantry/Settings: Inventory management for ingredients and global color configuration for recipe origins.

## Success Criteria

- Ability to perform a full CRUD cycle on a recipe stored in a Google Drive folder.
- Cooking mode correctly bundles steps and provides functioning timers.
- Pantry inventory correctly flags missing ingredients when viewing a recipe.
- Interface remains fully functional when offline after initial load, provided user has cached assets.
- Device screen remains active during the execution of the Cooking Mode.


---

# 2. App structure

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


---

# 3. Data model

## Data Model

### RecipeCard
Represents an individual recipe document stored as a JSON file in Google Drive.
- **id** (string, required) — UUID for the recipe folder.
- **title** (string, required) — The name of the recipe.
- **origin** (string, required) — Country of origin for color-coding.
- **cook_time** (number, required) — Total time in minutes.
- **rating** (number, required) — 1 to 5 integer.
- **meat_type** (string, required) — e.g., Poultry, Beef, Vegan, Vegetarian.
- **pot_count** (number, required) — Number of pots/pans required.
- **ingredients** (array, required) — List of objects {name: string, quantity: string}.
- **steps** (array, required) — List of objects {action: string, ingredient_ids: array, heat: string, duration: number}.
- **image_paths** (array, required) — List of filenames stored in the folder.

### LocalPantry
Stored in browser LocalStorage to track user-specific inventory.
- **user_id** (string, required) — Unique device key.
- **owned_ingredients** (array, required) — List of ingredient IDs currently in stock.
- **cooked_history** (array, required) — List of recipe IDs cooked by the user.

## Relations
- RecipeCard is the source of truth for all users. Pantry is specific to the browser instance. When a RecipeCard is deleted from Drive, all local references in cooked_history should be purged.

## Permissions
- Read/Write for all authenticated users with Google Drive access. No role-based restrictions.

## Example Record (RecipeCard)
```json
{
  "id": "recipe-123",
  "title": "Chicken Curry",
  "origin": "India",
  "cook_time": 45,
  "rating": 5,
  "meat_type": "Poultry",
  "pot_count": 1,
  "ingredients": [{"name": "Chicken", "quantity": "500g"}],
  "steps": [{"action": "Cook", "ingredient_ids": ["chicken-id"], "heat": "medium", "duration": 15}],
  "image_paths": ["main.webp"]
}
```

## Seed Data
- A master list of ingredients should be generated on the first run, including categories: Meat, Fish, Dairy, Veg, Starch.
- Default origin colors: India: #FF9933, France: #0055A4, Italy: #009246.

## Uniqueness Constraints
- Each RecipeCard ID must be unique within the Google Drive root folder.
- Each ingredient name within the master ingredient table must be unique.


---

# 4. Design system

## Art Direction
Le CoookBoook is playful, organized, and approachable, using a vibrant palette and soft geometry to make recipe management feel like a joyful task rather than a chore. Avoid rigid corporate layouts; lean into rounded corners, friendly typography, and intuitive, icon-heavy navigation.

## CSS Custom Properties
:root {
--bg: #FAFAF9;
--surface: #FFFFFF;
--surface-raised: #F5F5F4;
--text-primary: #1C1917;
--text-secondary: #57534E;
--text-muted: #A8A29E;
--border: #E7E5E4;
--primary: #F59E0B;
--primary-hover: #D97706;
--primary-foreground: #FFFFFF;
--accent: #10B981;
--success: #22C55E;
--warning: #F59E0B;
--danger: #EF4444;
--font-sans: 'Inter', sans-serif;
--spacing-2: 2px;
--spacing-4: 4px;
--spacing-8: 8px;
--spacing-12: 12px;
--spacing-16: 16px;
--spacing-24: 24px;
--spacing-32: 32px;
--spacing-48: 48px;
--spacing-64: 64px;
--radius-md: 8px;
--radius-lg: 16px;
--shadow-sm: 0 1px 2px rgba(0,0,0,0.05);
--shadow-lg: 0 10px 15px -3px rgba(0,0,0,0.1);
--width-sm: 400px;
--width-md: 800px;
--width-lg: 1200px;
--transition: 0.2s ease-in-out;
}

## Typography
- Display: 48px, 1.2, 800 weight.
- H1: 32px, 1.3, 700 weight.
- H2: 24px, 1.4, 600 weight.
- H3: 18px, 1.4, 600 weight.
- Body: 16px, 1.6, 400 weight.
- Small: 14px, 1.5, 400 weight.
- Label: 12px, 1.4, 600 weight, uppercase.

## Component Rules
- Buttons: Height 48px, padding 0 24px, border-radius var(--radius-md). Primary: bg var(--primary), text var(--primary-foreground). Ghost: bg transparent, border 1px var(--border).
- Inputs: Height 48px, border 1px var(--border), padding 0 12px, border-radius var(--radius-md).
- Cards: Background var(--surface), border 1px solid var(--border), shadow var(--shadow-sm), radius var(--radius-lg).
- Focus: Outline 2px solid var(--primary), offset 2px.
- Accessibility: Minimum 44x44px touch targets. Contrast ratio > 4.5:1.


---

# 5. Layout specifications

## Global Shell
- Header Height: 64px.
- Content Max Width: 1200px.
- Gutters: 24px (desktop), 16px (tablet), 8px (mobile).
- Vertical Spacing Scale: 8px, 16px, 24px, 32px, 48px.

### Dashboard Layout
- FilterBar: Horizontal row at top, 16px gap between filters.
- Grid: 4 columns (desktop), 3 columns (tablet), 1 column (mobile).
- Grid Gap: 24px.
- Card dimensions: Min-height 300px, responsive width to container.

### RecipeDetail Layout
- Header: 48px high, back arrow left, action icons right.
- Layout: 2 column layout on desktop (50/50), 1 column stack on tablet/mobile.
- Left column: Image gallery and basic info.
- Right column: Ingredients list (checkboxed) and Steps list.

### AddRecipe Layout
- Single column form container with 600px max-width.
- Form padding: 32px.
- Input spacing: 24px vertical between form fields.

### CookingMode Layout
- Full screen fixed overlay.
- Centered content: 80vh height.
- TimerWidget: 128px diameter circle UI with central timer text.
- Controls: Bottom row with 64px tall buttons (Back, Next).

### Responsive Reflow Rules
- Desktop (1280px+): Grid items scale 4 per row, sidebar navigation.
- Tablet (768-1024px): Grid items 3 per row, text elements scale down by 10%.
- Mobile (<768px): Navigation converts to hamburger menu, grid items stack 1 per row, image aspect ratio forces 16:9.


---

# 6. Interactions & states

## Interaction Flows
1. Adding a Recipe: User clicks "Add New". System opens modal. User inputs Title, Country (select), Time, Rating, Ingredients. Step inputs use "ING" shortcut to trigger ingredient table popup. System auto-bundles identical ingredients.
2. Cooking Mode: User selects recipe. Clicks "Cook". Screen enters fullscreen. Displays "Prepare ingredients". Buttons: "Back", "Next" (with step count display).
3. Stock Filtering: User updates "My Ingredients" (Local Storage). Recipe view cross-references this, highlighting missing items in red text.

## Screen States
### Recipe Dashboard
- Empty: "No recipes found. Add your first recipe to get started."
- Loading: Simple pulse animation on card skeletons.
- Error: "Failed to connect to Google Drive. Check permissions."
- Success: Grid of recipe cards.

### Cooking Modal
- Empty: Not applicable.
- Loading: "Preparing your cooking station..."
- Error: "Step data corrupt."
- Success: Step instructions, ingredient list, and Timer controls.

## Keyboard/Accessibility
- Escape to close modals.
- Tab navigation follows logical flow (Form -> Submit).
- Screen readers announce cooking step changes.


---

# 7. Build plan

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


---

Begin. Report the files you create and any decision you had to make where the specification was silent.
