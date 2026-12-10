You are building an application from the specification below. Implement it completely and literally: every screen, field, state and style rule described here must exist in the finished product. Where the specification is silent, make the smallest sensible decision and keep going.

App name: Le CoookBoook
Target stack: A HTML file that can stored the database 

What it is: A collaborative, browser-based recipe library using Google Drive as a persistent storage backend for shared JSON recipe files and image assets.

Treat each numbered section as binding. Work through the build plan in order, and finish with the acceptance checklist at the end of it.



---

# 1. App overview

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
- Include heat levels and temperatures in the cooking instructions.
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
- Ingredient-aware conversion uses catalogue mass equivalents for recognized solids and volume for known liquids. Recipe ingredients and cooking prep preserve source tsp/tbsp; shopping totals preserve small dry spoon amounts. Dry or unknown ingredients lacking a weight reference retain their volume measures. Original saved quantities and the original-units option remain available.
- Interface remains fully functional when offline after initial load, provided user has cached assets.
- Device screen remains active during the execution of the Cooking Mode.

---

# 2. App structure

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
- StepBuilder: Multiline instructions, ingredient selection, optional section, and timer fields for minutes and seconds.

### CookingMode
- Header: ProgressTracker, ScreenAwakeToggle.
- Body: CurrentStepCard (Large text for step instructions), TimerWidget (Start/Stop/Reset), BackButton, NextButton.
- Finish: Save cooking history and return directly to the recipe.

### Shopping List
- Header: Title "Shopping list" and a top-right Metric / Imperial switch; list actions include copy, print, and clear.
- Content: Recipe picker with selection checkboxes and per-recipe servings alongside a combined ingredient checklist that recalculates automatically as selections or serving counts change.
- Quantities: Merge compatible units and retain incompatible measures as separate rows. Follow Settings default units, falling back to metric for Recipe default: g/kg and mL/L, retaining small dry spoon amounts. Imperial view uses oz/lb and imperial fl oz/pints. Keep counts, descriptive text, and package structure intact while converting recognized content weights.
- Ingredient-aware measures: Use ingredient catalogue measurement preferences and exact weight references. Dry totals supplied entirely in spoons stay in tsp/tbsp below ¼ US cup (4 tbsp); larger totals convert to mass only with a known reference, and any explicit mass contribution keeps the combined total in mass units. Stock and other known liquids remain volumes. Dry or unknown ingredients lacking a reference retain spoon/cup measures; density is never guessed. Source amounts follow the same small-spoon policy.
- Persistence: Automatically save selected recipes, calculated quantities, checked items, and the selected unit system in this browser. Switching units updates the checklist, source quantities, copy, and print without changing recipe data or checked items.

### Settings
- Cookbook settings for categories and cuisine colors appear only for the connected owner of the configured Drive folder. Changes save to the shared Drive root.
- Your preferences: Theme, background selection/appearance, default servings, and default units, stored only in this browser. Background offers a visual radio picker for Default, Christmas, and Easter, plus live-preview Visibility/Saturation sliders and Reset.
- Default units: Recipe default, Metric, or Imperial, saved for this browser. Recipe default is the initial preference and shows recipe measurements as written; Metric and Imperial convert recipe ingredients and cooking prep while retaining source tsp/tbsp at every serving scale.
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

---

# 3. Data model

## Data Model

### RecipeCard
Represents an individual recipe document stored as a JSON file in Google Drive.
- **schema_version** (number) — The current import schema is version 4. Imports also accept unversioned recipes and versions 1–3. Recipe reads preserve newer stored schema versions and unknown metadata.
- **id** (string, required) — Stable recipe identifier, independent of title or category folder location.
- **title** (string, required) — The name of the recipe.
- **category** (string) — A shared configured category, with Uncategorized as the fallback for older recipes. Existing unconfigured labels remain readable and editable. Imported categories must match configured choices or Uncategorized.
- **origin** (string, required) stores the recipe's cuisine for color coding. The import prompt uses `cuisine`, and the importer also accepts the legacy `origin` key.
- **cook_time** (number, required) — Total time in minutes.
- **servings** (number, optional) — Original number of people the ingredient amounts serve. User adjustments change displayed amounts without changing the saved recipe.
- **rating** (number, required) — Last saved integer from 1 to 5. Viewers select five stars filled from the left on recipe details. Connected shared recipes use a dedicated rating-only update against the latest remote JSON; disconnected and device-only recipes save locally. Ratings preserve author and all other fields. Browser controls show progress, roll back failures, and support arrow keys/Home/End.
- **meat_type** (string, required) — e.g., Poultry, Beef, Vegan, Vegetarian. Keep and display the saved single classification. Retain both dietary search terms for Vegan recipes; selecting the Vegetarian filter also selects Vegan by default, with independently adjustable checkboxes.
- **pot_count** (number, required) holds the number of pots and pans required. The editor and importer accept nonnegative whole numbers. Saved counts determine which inclusive thresholds the dashboard can offer.
- **advance_prep** (boolean, optional) — Only true enables the card's clock indicator and the advance-prep notice on recipe details and the opening cooking screen. Missing legacy values mean off; section titles do not imply this flag.
- **advance_prep_note** (string, optional) — Source timing and task, e.g. “Marinate overnight.” A nonblank imported note requires advance_prep true. The editor clears the saved note when it is emptied or the toggle is turned off.
- **spicy** (boolean, optional) adds a chilli to the recipe card. **human** (boolean, optional) adds a person to the card for a human-written or tested recipe. The connected cookbook owner can set or clear the Human marker in the editor.
- **ingredients** (array, required) — List of objects with a plain ingredient name, quantity, optional ID, and optional free-text `prep` note. Cooking Mode includes only ingredients with nonblank prep notes in the opening checklist. Per-step ingredient lists resolve explicit or name-derived IDs and display recipe amounts using the selected servings and units; they do not infer split quantities. Shopping lists match ingredient names and compatible quantity dimensions.
- Ingredient rows can include an optional `tags` string array with alternate names that match in recipe and cooking instructions. IDs and quantities still come from the ingredient row.
- **steps** (array, required) — Ordered instructions with ingredient IDs, `duration_seconds` as a nonnegative whole number, and an optional `stage` of `prep`, `cook`, or `finish`. Use 0 for steps without a timer or an empty array when the prep checklist covers the entire recipe. Legacy `duration` values represent minutes. Changing a timer in the editor upgrades legacy steps to seconds. Include heat levels and temperatures in the instructions.
- Ingredient and step rows may include **section** (string, optional), a human-readable title such as “Sauce” or “Day before.” Trim and collapse whitespace in authored/imported titles. Adjacent rows with the same title form a section; repeated titles separated by other rows remain separate, preserving order and global step numbering. Blank titles remain unsectioned. Import stage order runs prep → cook → finish within each contiguous section and may restart in a new section. Repeated ingredient names in different components retain separate quantities and unique IDs; shopping totals still combine compatible amounts by ingredient identity.
- The step ingredient picker lists the current recipe's ingredients with section/quantity labels and explicit IDs. New manual rows with colliding or empty name-derived IDs receive unique stable IDs; selecting an implicit ingredient pins its ID so renaming it preserves step references. Untouched unique legacy ingredients can retain their implicit IDs.
- **image_paths** (array, required) — List of attached image filenames or image URLs. Device-only recipes can store pasted or uploaded photos inline until saved to Drive.

### SharedCookbookSettings
Stored in cookbook-settings.json in the configured Drive root, with a browser cache scoped to that folder.
- **schema_version** — 1. Reject malformed or unsupported future settings versions before a write.
- **categories** — Ordered list of names. Defaults: Dinner, Breakfast, Starter, Dessert, Drink, Sauce, Bread. Uncategorized is a reserved fallback added to UI choices; legacy custom recipe labels are retained.
- **originColors** maps canonical cuisine names to six-digit hex colors. Registering a new cuisine assigns and saves a random palette color without changing existing colors.
- Unknown shared fields are preserved. Personal theme, background selection/appearance, default servings, default units, and recipe serving overrides are excluded from shared settings.
- Manual changes to shared categories and cuisine colors require a connection as the configured Drive folder owner. Connected writes re-read remote settings and check changes against the loaded baseline. The UI reports conflicts and write failures.

### IngredientCatalog
Bundled shared ingredient definitions used by ingredient selection, recipe display, and shopping-list conversion.
- **measurement** — Preferred measure: `mass`, `volume`, or `count`; unmatched ingredient names return `unknown`. A preferred unit alone does not provide density.
- **weightReference** (optional) — Ingredient-specific approximate `{grams, unit}` equivalent, with a US recipe reference unit such as `cup` or `tsp`. Keep this reference on the catalogue item alongside its exact ingredient-name aliases. Ground and whole forms have separate identities; do not infer a weight reference for ambiguous names or unknown foods.
- Recipe ingredients and cooking prep retain source tsp/tbsp at every serving scale in Metric and Imperial. Larger recognized dry measures can convert using their weight reference; known liquids remain volume, while dry or unknown ingredients lacking a reference retain their source volume measures.

### LocalShoppingList
Stored in browser localStorage, separately from shared recipes and settings.
- Recipe selections retain recipe IDs, titles, original servings, selected servings, and ingredient snapshots.
- Generated items retain the ingredient name, metric quantity, source recipes, and checked state. Display quantities are recalculated from the original ingredient snapshots; recognized amounts are combined at full precision before formatting to avoid drift when switching units.
- Ingredient catalogue references allow compatible dry volume and mass measures to combine. Dry totals supplied entirely in spoons stay in tsp/tbsp below ¼ US cup (4 tbsp); at or above that amount they display as mass only when a known ingredient weight reference exists. Any explicit mass contribution keeps the combined total in mass units. Without a reference, dry or unknown ingredient volumes retain spoon/cup measures. Known liquids display in volume units. Source amounts follow the same small-spoon policy. These approximate conversions do not rewrite saved recipe quantities or treat every cup as water.
- Compatible quantity dimensions can be summed after scaling. Different dimensions remain separate; ranges and package descriptions keep their structure, and unknown text remains unchanged. Recognized weights inside package descriptions convert with the selected units.
- A changed recipe selection or serving count immediately recalculates and saves the list. Checked items remain checked only when their calculated amount is unchanged.
- The saved shopping-list unit system follows Default units unless manually changed using the list switch. Recipe default falls back to metric (g/kg and mL/L) for converted totals, retaining small dry spoon amounts. Imperial view uses oz/lb and imperial fl oz/pints, with the same display policy applied to checklist amounts, source amounts, copy, and print. Changing this display setting preserves checked items and the original shared recipe quantities.

### LocalSettings
- **permanentIngredients** stores the browser's list of terms to highlight in recipe and cooking instructions. Defaults to Salt and Pepper. An empty list turns off the extra highlights.
- **backgroundFile** optionally stores one of the three built-in image filenames. An absent value uses the configured background, currently Default (`default.png`); a matching selected filename on Drive overrides the built-in image while connected.
- **backgroundSaturation** (0–150%) and **backgroundOpacity** (Visibility, 0–100%) store personal appearance overrides. Missing overrides use theme-default saturation (88% light, 82% dark) and 100% visibility; zero is valid. Reset clears the saved selection and slider overrides when Save Settings succeeds.
- **defaultUnitSystem** stores the browser preference: Recipe default, Metric, or Imperial. An absent preference starts at Recipe default, which displays recipe measurements as written.
- Metric or Imperial converts recipe ingredients and cooking prep while retaining source tsp/tbsp. Per-recipe swaps temporarily override this preference; changing Default units clears those swaps and resets the shopping list to the new default, with metric as its fallback for Recipe default.
- Default-unit changes preserve original recipe quantities, serving counts, and checked shopping items.

### LocalCookingHistory
A separate localStorage record stores the unique recipe IDs cooked on this device. Finishing a recipe saves its ID and exits cooking mode directly. Existing history is preserved during the storage transition.

## Relations
- RecipeCard is the source of truth for shared recipes. Shopping lists and cooking history are specific to the browser instance. Deleting a recipe removes its ID from local cooking history; saved shopping snapshots retain the information needed for the planned shop.

## Permissions
- The signed-in owner of the configured Drive folder is the cookbook administrator. The administrator can edit, move, or delete recipes by other authors, subject to Drive permissions. Contributors can edit, move, or delete their own recipes. Legacy recipes without an author retain their existing compatibility behavior. Viewers with Drive write access can save ratings through a dedicated operation.

## Example Record (RecipeCard)
```json
{
  "schema_version": 4,
  "id": "recipe-123",
  "title": "Chicken Curry",
  "category": "Dinner",
  "origin": "India",
  "cook_time": 45,
  "rating": 5,
  "meat_type": "Poultry",
  "pot_count": 1,
  "advance_prep": false,
  "ingredients": [{"name": "Chicken", "quantity": "500g", "prep": "Cut into bite-sized pieces.", "section": "Curry"}],
  "steps": [{"section": "Cooking", "stage": "cook", "action": "Cook the chicken over medium heat", "ingredient_ids": ["chicken"], "duration_seconds": 900}],
  "image_paths": ["main.webp"]
}
```

## Seed Data
- A master list of ingredients should be generated on the first run, including categories: Meat, Fish, Dairy, Veg, Starch.
- The default cuisine colors are `#FF9933` for India, `#0055A4` for France, and `#009246` for Italy.
- Shared category defaults: Dinner, Breakfast, Starter, Dessert, Drink, Sauce, Bread; Uncategorized fallback for missing categories.

## Uniqueness Constraints
- Each RecipeCard ID must be unique within the Google Drive root folder.
- Category names match case-insensitively and cannot contain slashes or control characters. Folder relocation must retain stable recipe and attachment IDs.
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
- Accessibility: Minimum 44x44px touch targets, with the selected compact recipe-rating controls using 30x32px buttons. Contrast ratio > 4.5:1.

---

# 5. Layout specifications

## Global Shell
- Header Height: 64px.
- Content Max Width: 1200px.
- Gutters: 24px (desktop), 16px (tablet), 8px (mobile).
- Vertical Spacing Scale: 8px, 16px, 24px, 32px, 48px.

### Dashboard Layout
- FilterBar: Horizontal row at top, 16px gap between filters.
- Category, Cuisine, and Meat filters support multiple selections. Time and pot count each show one inclusive maximum, and rating shows one inclusive minimum. Pot count thresholds reflect saved recipe counts.
- Grid: 4 columns (desktop), 3 columns (tablet), 1 column (mobile).
- Grid Gap: 24px.
- Card dimensions: Min-height 300px, responsive width to container.
- Category groups: A small heading and horizontal separator above each nonempty group, retaining the selected grid/list layout within every group.

### RecipeDetail Layout
- The transparent toolbar has a back arrow or Recipes on the left and Edit on the right for the recipe author or configured Drive folder owner. Individual buttons retain their own backgrounds for contrast.
- Rating: Five compact adjacent star buttons on recipe details, filled from the left through the selected rating. All viewers can rate, with keyboard selection, one tab stop, and disabled controls while a save is pending. The recipe header wraps to fit narrow screens.
- Layout: 2 column layout on desktop (50/50), 1 column stack on tablet/mobile.
- Left column: Image gallery and basic info.
- Right column: Ingredients with serving controls and Add to shopping list action, followed by steps.

### ShoppingList Layout
- Desktop: Recipe selection and servings beside the ingredient checklist, which updates automatically as the selections change.
- Header: A compact Metric / Imperial switch at the top right, initially following Settings default units with a metric fallback for Recipe default.
- Tablet/mobile: Selection and checklist stack in one column, with controls wrapping to fit.
- Checked items remain legible with a visible completed state.
- Print view contains the list with recipe sources and quantities in the selected unit system, with navigation and selection controls hidden.

### AddRecipe Layout
- Single column form container with 600px max-width.
- Form padding: 32px.
- Input spacing: 24px vertical between form fields.
- Category selector sits with recipe metadata and follows the shared cookbook category order.
- Ingredient and step rows have optional section-title inputs with suggestions shared across the recipe. A separate Requires advance prep checkbox enables an optional timing note. Removing a title clears that row's section; disabling advance prep clears its saved timing note.
- Card emoji uses a preview button that opens the full searchable emoji picker in a modal, with category navigation, skin-tone choices, and a Use default action. The picker fits mobile screens and follows the selected theme.
- Ratings remain on the recipe detail page. The editor preserves the existing rating and does not show a rating field.

### Settings Layout
- Shared Cookbook controls and Your preferences occupy separate cards, with a clear indication of Drive-shared versus device-only saving.
- The Cookbook section shows the category list and cuisine colors to the connected Drive folder owner. Personal preferences include appearance, default servings, and default units.
- Background sits under Your preferences with a visual radio grid for Default, Christmas, and Easter, followed by Visibility (0–100%) and Saturation (0–150%) sliders, current percentage labels, and Reset. Image and appearance choices preview immediately; Save Settings stores them only in this browser. The grid wraps to fit mobile widths and keeps labels visible.
- Categories use individual name rows with a remove icon and an Add category button, matching the cuisine controls. Add and remove actions take effect when Save Settings is pressed; duplicate, empty, invalid, and reserved names receive field validation.
- Developer appears under personal preferences with Dev: Refresh app, progress, and a retryable error. Refresh reloads current app files while preserving all saved browser data and Google authorization.

### CookingMode Layout
- Full screen fixed overlay.
- Scrollable content between the fixed header and footer. Separate opaque panels keep tasks, ingredients, and the timer readable over the selected background.
- Desktop: Task beside a 320px sidebar containing the current step's ingredient amounts and optional timer. Mobile: Panels stack in reading order.
- TimerWidget: 240px diameter circle on desktop and 216px on mobile, with large central timer text and start/pause plus minute adjustment controls.
- Header screen-awake control: Visible text and indicator distinguish On, Off, pending, and unavailable states; a tooltip explains the action or limitation.
- Prep checklist includes only ingredients with prep notes. Back on the opening screen exits to the recipe without marking it cooked.
- Prep checklist headings follow ingredient sections in their original order. Tasks show the current step section; the opening screen shows the recipe's advance-prep notice when enabled.
- Controls: Bottom row with 64px tall buttons (Back, Next/Finish).

### Responsive Reflow Rules
- Desktop (1280px+): Grid items scale 4 per row, sidebar navigation.
- Tablet (768-1024px): Grid items 3 per row, text elements scale down by 10%.
- Mobile (<768px): Navigation converts to hamburger menu, grid items stack 1 per row, image aspect ratio forces 16:9.

---

# 6. Interactions & states

## Interaction Flows
1. Adding a Recipe: User opens Add Recipe, chooses a category, and enters the title, cuisine, time, and ingredients. Card emoji opens a locally bundled full picker with search, category navigation, skin-tone choices, and Use default. Selecting an emoji updates the editor preview; closing or pressing Escape returns focus to the trigger. Navigation closes the picker so delayed selections cannot change a different recipe. Ratings are managed on the recipe detail page; the editor preserves an existing rating. The import prompt uses schema version 4, step timers in seconds, shared categories, and the `cuisine` field. Imports also accept legacy `origin` values. Enter a nonnegative whole number for the pot and pan count. It preserves source tsp/tbsp for solids and liquids, including in prep notes and instructions, and prefers source metric amounts for larger measurements. Larger solid volumes convert to mass only with reliable ingredient-specific equivalents; known liquids use metric volumes. Unknown equivalents retain the original cup or spoon measurement without invented density or unnecessary clarification. The prompt does not invent spoon equivalents from source weights. Legacy imports without a category use Uncategorized. Step inputs use "ING" to open ingredient selection.
2. Cooking Mode: The user selects a recipe, starts cooking, and works through a checklist of ingredients with prep notes, followed by the cooking steps. Back from the checklist returns to the recipe without recording completion. Each task has a separate panel; an adjacent ingredient list shows recipe quantities scaled to the current servings and units, and stacks below on mobile. Timed steps have a large timer panel with start/pause and one-minute and ten-second adjustments. Screen awake shows the actual browser lock state, with hover help and an explicit unavailable state if unsupported. Finish saves the recipe in cooking history and returns directly to the recipe, including when cooking was opened via a direct link.
3. Shopping List: Users select one or more recipes and set servings. The combined ingredient checklist recalculates and saves immediately whenever a selection or serving count changes. They can also add a recipe directly from its detail page using its current servings. The first click confirms Added ✓ and stays on the recipe. Clicking Added ✓ opens the list if the recipe snapshot and servings already match; changing either makes the next click add or update those amounts first. Revisited recipes recognize an existing matching addition. Compatible quantities combine; descriptive amounts, ranges, package sizes, and incompatible measures keep their meaning. Users check off items, copy or print the list, or clear the plan. Selections and checked items save in the browser.
4. Shopping Units: The list follows Settings default units, using metric for Recipe default, retaining small dry spoon amounts. The top-right Metric / Imperial switch immediately changes the checklist, source amounts, copy, and print; its setting persists in this browser. Counts and unknown text remain unchanged, and recognized weights inside package descriptions convert. Switching units preserves checked items and the original shared recipes.
5. Default Units: Users choose Recipe default, Metric, or Imperial in Settings. Recipe default is the initial preference and shows original recipe measurements; explicit Metric or Imperial applies to recipe ingredients and cooking prep. A manual recipe swap or shopping-list switch can override the default. Changing the global default clears temporary recipe swaps and resets list units to the new preference, using metric for Recipe default, while preserving recipes, servings, and checked items.
6. The connected Drive folder owner edits categories and cuisine colors in Cookbook Settings. Personal preferences stay in this browser. Shared saves check the latest Drive file against the loaded baseline and report conflicts. Newly used cuisines receive a saved random color.
7. Category Changes: The dashboard groups recipes and offers a category filter. When the recipe author or Drive folder owner saves a category change, the existing recipe folder moves and keeps its recipe and photo IDs. Connecting or browsing reads legacy and categorized layouts without moving data.
8. Dietary Filtering: Selecting Vegetarian also checks Vegan by default. Each checkbox can then be adjusted independently, so Vegetarian alone matches Vegetarian recipes and Vegan alone matches Vegan recipes. Cards and detail pages display only the saved classification, so Vegan recipes show only Vegan, with the original meat_type stored unchanged. Vegetarian search still includes Vegan recipes.
9. Category, Cuisine, and Meat allow multiple selections. Match any selected choice within one of those groups and every active filter. Time and pot count use one inclusive maximum, and rating uses one inclusive minimum. Pot count choices reflect saved recipe counts.
10. Ingredient-Aware Conversion: Recipe ingredients and cooking prep retain source tsp/tbsp in every unit mode. Larger measures use exact catalogue weight references for known solids and volume for known liquids; a US cup of plain/all-purpose flour can display approximately 120 g while a cup of stock displays approximately 237 mL. Shopping totals made entirely from dry spoons retain spoons below ¼ US cup (4 tbsp), then use weight when a reliable reference exists; explicit weight contributions keep combined totals in weight units. Dry or unknown ingredients lacking a reference retain volume measures. Original recipes remain unchanged and available through the unit controls.
11. Background Appearance: In Settings → Your preferences → Background, users choose Default, Christmas, or Easter from a visual radio grid. Visibility (0–100%) fades the image into the theme background and Saturation (0–150%) adjusts color, with 0% grayscale and 100% original color. Image, slider, and theme changes preview immediately. Leaving Settings without saving restores the saved selection and appearance. Reset previews the configured background (currently Default), 100% visibility, and theme-default saturation (88% light, 82% dark); Save Settings persists the choice or reset only in this browser. App and cooking backgrounds use the selected built-in image or its matching Drive override without changing image files or shared settings.
12. Recipe Sections and Advance Prep: Type a section title on ingredient or step rows, reusing suggestions to group adjacent rows. Preserve row order and global step numbers when displaying sections; show the current step's section in cooking mode and group only ingredients with prep notes in its checklist. Requires advance prep enables a clock badge and a notice with optional source timing. Clearing the note or disabling the flag removes the stored note. Schema 3 JSON supports these fields and distinct component ingredient amounts; legacy imports remain supported. Section names alone never enable advance prep.
13. Viewer Ratings: Select a star to set the recipe's last saved rating, filling all stars to its left. Viewers can also use arrow keys, Home, and End. Show the selected value immediately and disable duplicate saves while pending; restore the previous value on failure. Connected rating-only saves preserve remote authorship and metadata. The recipe author and the Drive folder owner can edit or delete authored recipes. Returning to the dashboard shows the updated rating.
14. Developer Refresh: From Settings, Dev: Refresh app downloads fresh HTML and current local scripts/styles, refreshes loaded local assets, clears only app-scoped CacheStorage requests, and reloads the current query/route with a fresh cache key. It never clears localStorage, sessionStorage, Google authorization, preferences, recipes, shopping lists, or history. Keep the page open and show a retryable error if required files cannot be refreshed. Block refresh during a pending save or Drive connection; suppress automatic navigation if the user has left the page during the refresh.

## Screen States
### Recipe Dashboard
- Empty: "No recipes found. Add your first recipe to get started."
- Loading: Simple pulse animation on card skeletons.
- Error: "Failed to connect to Google Drive. Check permissions."
- Success: Category groups of recipe cards, honoring category and other filters.

### Cookbook Settings
- Offline, use cached cookbook configuration and save personal preferences on this device. The shared cache is scoped to the configured Drive folder.
- The connected Drive folder owner can save categories and cuisine colors to the shared root JSON. Personal preferences save in this browser for every user.
- Error: Show invalid configuration, unsupported schema, remote conflicts, and write failures without claiming the save succeeded.

### Cooking Modal
- Empty: Not applicable.
- Loading: "Preparing your cooking station..."
- Error: "Step data corrupt."
- Success: Step instructions, ingredient list, and Timer controls.

### Shopping List
- Empty: Prompt to select recipes; the checklist appears automatically as recipes are selected.
- Updated plan: Immediately display and save revised quantities after recipe selections or servings change.
- Error: Explain storage or clipboard failures without claiming the action succeeded.
- Success: Ingredient checklist with source recipes, quantities, and completion count.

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

---

Begin. Report the files you create and any decision you had to make where the specification was silent.
